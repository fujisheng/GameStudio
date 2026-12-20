import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { PluginStoreSection } from "./PluginStoreSection";
import { UpdateDistributionSettingsCard } from "./UpdateDistributionSettingsCard";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { resolveConnectionRuntimeSignal } from "../lib/status-signals";
import {
  OUTPUT_LANGUAGE_META,
  SCHEDULING_TASK_TYPE_META,
  compareCapabilityTiers,
  getOutputLanguageMeta,
  inferModelCapabilityTier,
  normalizeLegacyModelSelection,
  normalizeModelFallbackPolicy,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  parseModelDisplayMeta,
  parseRelayPairingString,
  type ModelFallbackPolicy,
  type OutputLanguage,
  type PreMergeReviewMode,
  type SchedulingTaskType,
  type TaskTypeRoutingRule,
  type TasteProfile,
  type TasteProfileCategory,
} from "@gamestudio/protocol";
import {
  api,
  type ClientConnectInfo,
  type DiscoveredProviderInfo,
  type RelayPairingCodeResponse,
  type RelayPublicConfig,
  type TrustLevel,
} from "../lib/api";
import { STUDIO_PALETTES } from "../lib/palettes";
import {
  CHAT_FONT_PRESETS,
  CHAT_FONT_SIZE_OPTIONS,
  CHAT_LINE_HEIGHT_OPTIONS,
  CODE_FONT_PRESETS,
  CODE_FONT_SIZE_OPTIONS,
  CODE_LINE_HEIGHT_OPTIONS,
  DEFAULT_STUDIO_TYPOGRAPHY,
  UI_FONT_PRESETS,
  UI_FONT_SIZE_OPTIONS,
  applyStudioTypographyAttributes,
  getChatFontPreset,
  getCodeFontPreset,
  getUiFontPreset,
  isDefaultStudioTypography,
  normalizeStudioTypography,
  type ChatFontId,
  type ChatLineHeightId,
  type CodeFontId,
  type CodeLineHeightId,
  type StudioTypographySettings,
  type UiFontId,
  type UiFontSizeId,
} from "../lib/typography";
import {
  defaultMarkdownPluginRegistry,
  useMarkdownPlugins,
} from "../lib/markdown-plugins";
import {
  getQuotaSourceLabel,
  getRemainingPercent,
} from "../lib/subscription-usage-ui";
import {
  clearRelayConnectionConfig,
  getRelayAccessToken,
  getRelayConnectionMeta,
  getServerBaseUrl,
  setRelayConnectionConfig,
  setServerBaseUrl,
} from "../lib/runtime";
import { getSavedRelayBackup, saveRelayBackup } from "../lib/lan-discovery";
import {
  SERVER_CONFIG_SETTINGS_SECTIONS,
  SETTINGS_GROUPS,
  SETTINGS_GROUP_BY_ID,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
  searchSettingsCatalog,
} from "../lib/settings-catalog";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MAX_LEFT_SIDEBAR_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
  type SendShortcutMode,
} from "../lib/store";
import { createDefaultBuiltinPluginRecords } from "../lib/plugins";
import {
  ModelEffortSelect,
  ModelSelect,
  NumberOptionSelect,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  sanitizeCleanBaseModels,
} from "./settings/SettingsControls";
import { StudioSelect } from "./ui/StudioSelect";

const WORKER_CONCURRENCY_OPTIONS = [
  { value: 1, label: "1 并发" },
  { value: 2, label: "2 并发" },
  { value: 3, label: "3 并发" },
  { value: 4, label: "4 并发" },
  { value: 5, label: "5 并发" },
  { value: 6, label: "6 并发" },
  { value: 8, label: "8 并发" },
  { value: 12, label: "12 并发" },
  { value: 16, label: "16 并发" },
];

const AUTO_HEAL_ROUND_OPTIONS = [
  { value: 0, label: "0 次（关闭）" },
  { value: 1, label: "1 次" },
  { value: 2, label: "2 次" },
  { value: 3, label: "3 次" },
  { value: 5, label: "5 次" },
  { value: 10, label: "10 次" },
];

const STALL_TIMEOUT_OPTIONS = [
  { value: 300, label: "5 分钟" },
  { value: 600, label: "10 分钟" },
  { value: 900, label: "15 分钟（推荐）" },
  { value: 1800, label: "30 分钟" },
  { value: 3600, label: "60 分钟" },
  { value: 7200, label: "2 小时" },
];

export function StudioSettingsView() {
  const {
    user,
    theme,
    toggleTheme,
    palette,
    setPalette,
    resetPalette,
    typography: studioTypography,
    setTypography: studioSetTypography,
    resetTypography: studioResetTypography,
    proMode,
    setProMode,
    notificationsEnabled,
    setNotificationsEnabled,
    sendShortcut,
    setSendShortcut,
    rightPanelWidth,
    setRightPanelWidth,
    resetRightPanelWidth,
    leftSidebarWidth,
    setLeftSidebarWidth,
    resetLeftSidebarWidth,
    runtimeStatus,
    studioSettings,
    setStudioSettingsSnapshot,
    studioPlugins: rawStudioPlugins,
    refreshStudioPlugins,
    setStudioPluginsSnapshot,
    subscriptionUsage,
    setSubscriptionUsageSnapshot,
    settingsSection,
    setSettingsSection,
    settingsAnchorId,
    clearSettingsAnchorId,
    can,
    loadingData,
    refreshAll,
    refreshRuntimeAndDispatch,
    triggerServerRestart,
    triggerSelfRebuildAndRestart,
    triggerClientUiReload,
    setAccountModalOpen,
    logout,
    connectionChannel,
    connectionSwitching,
    switchConnectionChannel,
    lanDiscoveryStatus,
    refreshLanDiscoveryStatus,
    approveLanPairing,
    rejectLanPairing,
    revokePairedDevice,
  } = useStudio();

  const section = normalizeSettingsSection(settingsSection);
  const setSection = setSettingsSection;
  const markdownPlugins = useMarkdownPlugins();
  const [fallbackPlugins, setFallbackPlugins] = useState(() =>
    createDefaultBuiltinPluginRecords(),
  );
  const studioPlugins = rawStudioPlugins ?? fallbackPlugins;
  const handlePluginsChange = setStudioPluginsSnapshot ?? setFallbackPlugins;
  const [fallbackTypography, setFallbackTypography] =
    useState<StudioTypographySettings>(() => ({ ...DEFAULT_STUDIO_TYPOGRAPHY }));
  const typography = studioTypography ?? fallbackTypography;
  const setTypography = useCallback(
    (patch: Partial<StudioTypographySettings>) => {
      if (studioSetTypography) {
        studioSetTypography(patch);
      } else {
        setFallbackTypography((prev) =>
          normalizeStudioTypography({ ...prev, ...patch }),
        );
      }
    },
    [studioSetTypography],
  );
  const resetTypography = useCallback(() => {
    if (studioResetTypography) {
      studioResetTypography();
    } else {
      setFallbackTypography({ ...DEFAULT_STUDIO_TYPOGRAPHY });
    }
  }, [studioResetTypography]);

  useEffect(() => {
    if (!studioTypography && typeof document !== "undefined") {
      applyStudioTypographyAttributes(document.documentElement, typography);
    }
  }, [studioTypography, typography]);

  const [searchQuery, setSearchQuery] = useState("");
  const searchMatches = useMemo(
    () => searchSettingsCatalog(searchQuery),
    [searchQuery],
  );

  const [localAnchorId, setLocalAnchorId] = useState<string | null>(null);
  const [highlightedAnchor, setHighlightedAnchor] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const targetAnchorId = settingsAnchorId || localAnchorId;
    if (!targetAnchorId) return;

    setHighlightedAnchor(targetAnchorId);
    const scrollTimer = window.setTimeout(() => {
      document
        .getElementById(targetAnchorId)
        ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }, 40);
    const clearTimer = window.setTimeout(() => {
      setHighlightedAnchor(null);
      setLocalAnchorId(null);
      clearSettingsAnchorId?.();
    }, 2200);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [settingsAnchorId, localAnchorId, section, clearSettingsAnchorId]);

  const [dispatcherAgent, setDispatcherAgent] = useState(
    studioSettings?.dispatcherAgent ?? "opencode2",
  );
  const [dispatcherModel, setDispatcherModel] = useState(
    studioSettings?.dispatcherModel ?? "",
  );
  const [dispatcherEffort, setDispatcherEffort] = useState(
    studioSettings?.dispatcherEffort ?? "",
  );
  const [workerAgent, setWorkerAgent] = useState(
    studioSettings?.workerAgent ?? "antigravity",
  );
  const [workerModel, setWorkerModel] = useState(
    studioSettings?.workerModel ?? "",
  );
  const [workerEffort, setWorkerEffort] = useState(
    studioSettings?.workerEffort ?? "",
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
  const [tierT1Model, setTierT1Model] = useState(
    studioSettings?.tierT1Model ?? "",
  );
  const [tierT2Model, setTierT2Model] = useState(
    studioSettings?.tierT2Model ?? "",
  );
  const [tierT3Model, setTierT3Model] = useState(
    studioSettings?.tierT3Model ?? "",
  );
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState(
    studioSettings?.dailyBudgetUsd ?? 0,
  );
  const [workerStallTimeoutSec, setWorkerStallTimeoutSec] = useState(
    studioSettings?.workerStallTimeoutSec ?? 900,
  );
  const [evolutionMode, setEvolutionMode] = useState<
    "off" | "approval_required" | "auto_project"
  >(studioSettings?.evolutionMode ?? "approval_required");
  const [taskRouting, setTaskRouting] = useState<
    Record<SchedulingTaskType, TaskTypeRoutingRule>
  >(() => normalizeTaskTypeRoutingConfig(studioSettings?.taskRouting));
  const [modelFallbackPolicy, setModelFallbackPolicy] =
    useState<ModelFallbackPolicy>(() =>
      normalizeModelFallbackPolicy(studioSettings?.modelFallbackPolicy),
    );
  const [expandedTaskFallbacks, setExpandedTaskFallbacks] = useState<
    Record<string, boolean>
  >({});
  const [studioTasteProfile, setStudioTasteProfile] = useState<TasteProfile | null>(
    null,
  );
  const [newTasteRule, setNewTasteRule] = useState("");
  const [newTasteCategory, setNewTasteCategory] =
    useState<TasteProfileCategory>("aesthetic");
  const [savingTasteItem, setSavingTasteItem] = useState(false);
  const [isSettingsDirty, setIsSettingsDirty] = useState(false);
  const isSettingsDirtyRef = useRef(false);
  const lastHydratedSettingsJsonRef = useRef<string | null>(null);

  const markSettingsDirty = useCallback(() => {
    isSettingsDirtyRef.current = true;
    setIsSettingsDirty(true);
  }, []);

  const hydrateFromStudioSettings = useCallback(
    (source: NonNullable<typeof studioSettings>) => {
      setDispatcherAgent(source.dispatcherAgent);
      setDispatcherModel(source.dispatcherModel);
      setDispatcherEffort(source.dispatcherEffort ?? "");
      setWorkerAgent(source.workerAgent);
      setWorkerModel(source.workerModel);
      setWorkerEffort(source.workerEffort ?? "");
      setOutputLanguage(normalizeOutputLanguage(source.outputLanguage));
      setTrustLevel(source.trustLevel);
      setMaxAutoHealRounds(source.maxAutoHealRounds);
      setMaxConcurrentWorkers(source.maxConcurrentWorkers ?? 3);
      setMergeAutoL0(source.mergeAutoL0 ?? true);
      setMergeStrategy(source.mergeStrategy ?? "no_ff");
      setFastPathEnabled(source.fastPathEnabled ?? true);
      setTierT1Model(source.tierT1Model ?? "");
      setTierT2Model(source.tierT2Model ?? "");
      setTierT3Model(source.tierT3Model ?? "");
      setDailyBudgetUsd(source.dailyBudgetUsd ?? 0);
      setWorkerStallTimeoutSec(source.workerStallTimeoutSec ?? 900);
      setEvolutionMode(source.evolutionMode ?? "approval_required");
      setTaskRouting(normalizeTaskTypeRoutingConfig(source.taskRouting));
      setModelFallbackPolicy(
        normalizeModelFallbackPolicy(source.modelFallbackPolicy),
      );
      lastHydratedSettingsJsonRef.current = JSON.stringify(source);
      isSettingsDirtyRef.current = false;
      setIsSettingsDirty(false);
    },
    [],
  );

  const [providers, setProviders] = useState<DiscoveredProviderInfo[]>(
    () => runtimeStatus?.providers ?? [],
  );
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectInfo, setConnectInfo] = useState<ClientConnectInfo | null>(
    null,
  );
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [appServerUrl, setAppServerUrl] = useState(() => getServerBaseUrl());
  const [clientRelayPairingInput, setClientRelayPairingInput] = useState("");
  const [clientRelayMeta, setClientRelayMeta] = useState(() =>
    getRelayConnectionMeta(),
  );
  const [clientHasRelayToken, setClientHasRelayToken] = useState(() =>
    Boolean(getRelayAccessToken()),
  );

  // 自建外网中转服务器（Relay）桌面端配置状态
  const [relayConfig, setRelayConfig] = useState<RelayPublicConfig | null>(
    null,
  );
  const [relayEnabled, setRelayEnabled] = useState(false);
  const [relayUrlInput, setRelayUrlInput] = useState("");
  const [relayNodeIdInput, setRelayNodeIdInput] = useState("");
  const [relayNodeNameInput, setRelayNodeNameInput] = useState("");
  const [relaySecretInput, setRelaySecretInput] = useState("");
  const [relayAllowLanInput, setRelayAllowLanInput] = useState(false);
  const [savingRelay, setSavingRelay] = useState(false);
  const [rotatingRelayToken, setRotatingRelayToken] = useState(false);
  const [reconnectingRelay, setReconnectingRelay] = useState(false);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [pairingResult, setPairingResult] =
    useState<RelayPairingCodeResponse | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lanActionBusyId, setLanActionBusyId] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<
    Record<
      string,
      {
        planLabel: string;
        quotaUnit: "usd" | "tokens" | "requests" | "credits" | "percent" | "";
        quotaLimit: string;
        resetCycle:
          | "hourly"
          | "rolling_5h"
          | "daily"
          | "weekly"
          | "monthly"
          | "billing_cycle"
          | "unknown";
      }
    >
  >({});
  const [savingQuotaProviderId, setSavingQuotaProviderId] = useState<
    string | null
  >(null);
  const [expandedQuotaOverrides, setExpandedQuotaOverrides] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (!subscriptionUsage) return;
    setQuotaDrafts((prev) => {
      const next = { ...prev };
      for (const item of subscriptionUsage.items) {
        if (item.kind !== "provider") continue;
        if (!next[item.providerId]) {
          next[item.providerId] = {
            planLabel: item.planLabel ?? "",
            quotaUnit: item.quota.unit ?? "usd",
            quotaLimit:
              item.quota.limit !== null && item.quota.limit > 0
                ? String(item.quota.limit)
                : "",
            resetCycle: item.quota.resetCycle,
          };
        }
      }
      return next;
    });
  }, [subscriptionUsage]);

  const handleSaveProviderQuota = async (providerId: string, clear = false) => {
    setSavingQuotaProviderId(providerId);
    setError(null);
    setNotice(null);
    try {
      const draft = quotaDrafts[providerId];
      const numericLimit =
        !clear && draft && draft.quotaLimit.trim() !== ""
          ? Number(draft.quotaLimit)
          : null;
      if (
        !clear &&
        numericLimit !== null &&
        (!Number.isFinite(numericLimit) || numericLimit < 0)
      ) {
        setError("额度上限必须为非负数字");
        return;
      }
      const res = await api.updateSubscriptionQuotaConfig(
        providerId,
        clear
          ? {
              planLabel: null,
              quotaUnit: null,
              quotaLimit: null,
              resetCycle: "unknown",
            }
          : {
              planLabel: draft?.planLabel.trim() || null,
              quotaUnit:
                numericLimit && numericLimit > 0 && draft?.quotaUnit
                  ? draft.quotaUnit
                  : null,
              quotaLimit:
                numericLimit && numericLimit > 0 ? numericLimit : null,
              resetCycle: draft?.resetCycle ?? "unknown",
            },
      );
      setSubscriptionUsageSnapshot(res.usage);
      if (clear) {
        setQuotaDrafts((prev) => ({
          ...prev,
          [providerId]: {
            planLabel: "",
            quotaUnit: "usd",
            quotaLimit: "",
            resetCycle: "unknown",
          },
        }));
      }
      setNotice(
        clear
          ? `已清除 ${providerId} 的手动额度上限（恢复自动/未知状态）`
          : `已保存 ${providerId} 的订阅额度配置`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "保存订阅额度配置失败",
      );
    } finally {
      setSavingQuotaProviderId(null);
    }
  };

  const applyRelayConfigToForm = (cfg: RelayPublicConfig) => {
    setRelayConfig(cfg);
    setRelayEnabled(cfg.enabled);
    setRelayUrlInput(cfg.relayUrl);
    setRelayNodeIdInput(cfg.nodeId);
    setRelayNodeNameInput(cfg.nodeName);
    setRelayAllowLanInput(cfg.allowInsecureLan);
  };

  const loadRelayConfig = async () => {
    try {
      const res = await api.getRelayConfig();
      applyRelayConfigToForm(res.config);
    } catch {
      // 忽略未支持或无权限时的拉取异常
    }
  };

  useEffect(() => {
    void api
      .getClientConnectInfo()
      .then((res) => setConnectInfo(res))
      .catch(() => undefined);
    void loadRelayConfig();
    void refreshLanDiscoveryStatus();
  }, [refreshLanDiscoveryStatus]);

  useEffect(() => {
    if (runtimeStatus?.providers && runtimeStatus.providers.length > 0) {
      setProviders(runtimeStatus.providers);
    }
  }, [runtimeStatus]);

  useEffect(() => {
    void api
      .getRuntimeProviders()
      .then((res) => {
        if (res.providers.length > 0) {
          setProviders(res.providers);
        }
      })
      .catch(() => undefined);
    void api
      .getStudioSettings()
      .then((res) => {
        if (res?.settings && !isSettingsDirtyRef.current) {
          setStudioSettingsSnapshot(res.settings);
        }
      })
      .catch(() => undefined);
    if (typeof api.getStudioTasteProfile === "function") {
      void api
        .getStudioTasteProfile()
        .then((res) => {
          if (res?.profile) setStudioTasteProfile(res.profile);
        })
        .catch(() => undefined);
    }
  }, [setStudioSettingsSnapshot]);

  useEffect(() => {
    if (!studioSettings) {
      return;
    }
    const serialized = JSON.stringify(studioSettings);
    if (
      isSettingsDirtyRef.current ||
      lastHydratedSettingsJsonRef.current === serialized
    ) {
      return;
    }
    hydrateFromStudioSettings(studioSettings);
  }, [studioSettings, hydrateFromStudioSettings]);

  const getModelsForProvider = useCallback(
    (providerId: string) =>
      providers.find((p) => p.id === providerId)?.models ?? [],
    [providers],
  );

  const getDefaultModelForProvider = useCallback(
    (providerId: string) => {
      const provider = providers.find((p) => p.id === providerId);
      if (!provider) return null;
      const defaultId = provider.defaultModelId?.trim();
      if (!defaultId) return null;
      return provider.models?.find((m) => m.id === defaultId) ?? null;
    },
    [providers],
  );

  const resolveModelAndEffortView = useCallback(
    (
      providerId: string,
      rawModelId: string,
      rawEffort: string | undefined,
      fallbackProviderId?: string,
      fallbackModelId?: string,
    ) => {
      const provider = providers.find((p) => p.id === providerId);
      const models = sanitizeCleanBaseModels(provider?.models ?? []);
      const normalized = normalizeLegacyModelSelection(
        rawModelId,
        rawEffort ?? "",
        models,
      );
      const defaultModel = getDefaultModelForProvider(providerId);
      const defaultModelHint = defaultModel
        ? (defaultModel.displayName?.trim() ||
          parseModelDisplayMeta(defaultModel.id, defaultModel.name).displayName)
        : null;

      let effectiveModel = normalized.matchedModel;
      if (!effectiveModel && !normalized.modelId) {
        if (fallbackProviderId && fallbackProviderId === providerId && fallbackModelId) {
          effectiveModel =
            models.find((m) => m.id === fallbackModelId.trim()) ?? defaultModel;
        } else {
          effectiveModel = defaultModel;
        }
      }

      const supportedEfforts = effectiveModel?.supportedEfforts;
      const hasSupportedEfforts = Boolean(
        supportedEfforts && supportedEfforts.length > 0,
      );
      const hasAnyEffortMetadata = Boolean(
        provider?.supportsEffort ||
          provider?.thoughtConfigOptionId ||
          models.some((m) => (m.supportedEfforts?.length ?? 0) > 0),
      );
      const isModelExplicitlyUnsupported = Boolean(
        effectiveModel && hasAnyEffortMetadata && !hasSupportedEfforts,
      );

      return {
        displayModelId: normalized.modelId,
        displayEffort: normalized.effort,
        matchedModel: normalized.matchedModel,
        effectiveModel,
        defaultModelHint,
        supportedEfforts,
        defaultEffort: effectiveModel?.defaultEffort ?? null,
        isModelExplicitlyUnsupported,
      };
    },
    [providers, getDefaultModelForProvider],
  );

  const reconcileEffortForModel = useCallback(
    (
      currentEffort: string | undefined,
      providerId: string,
      nextModelId: string,
    ): string => {
      const cleanEffort = (currentEffort ?? "").trim();
      if (!cleanEffort) return "";
      const models = sanitizeCleanBaseModels(getModelsForProvider(providerId));
      const targetModelId =
        nextModelId.trim() ||
        getDefaultModelForProvider(providerId)?.id ||
        "";
      const targetModel = targetModelId
        ? models.find((m) => m.id === targetModelId)
        : null;
      if (!targetModel) return cleanEffort;
      const efforts = targetModel.supportedEfforts;
      if (!efforts || efforts.length === 0) return "";
      const matched = efforts.find(
        (opt) => opt.value.toLowerCase() === cleanEffort.toLowerCase(),
      );
      return matched ? matched.value : "";
    },
    [getModelsForProvider, getDefaultModelForProvider],
  );

  const shouldClearIncompatibleModel = useCallback(
    (currentModel: string, prevProviderId: string, nextProviderId: string) => {
      const trimmed = currentModel.trim();
      if (!trimmed || prevProviderId === nextProviderId) return false;
      const prevModels = getModelsForProvider(prevProviderId);
      const nextModels = getModelsForProvider(nextProviderId);
      const belongsToPrev = prevModels.some((m) => m.id === trimmed);
      const supportedByNext = nextModels.some((m) => m.id === trimmed);
      return belongsToPrev && !supportedByNext;
    },
    [getModelsForProvider],
  );

  const knownAgentIds = Array.from(
    new Set([
      "opencode2",
      "antigravity",
      ...providers.map((p) => p.id),
      ...(runtimeStatus?.agents.map((a) => a.id) ?? []),
      ...(dispatcherAgent ? [dispatcherAgent] : []),
      ...(workerAgent ? [workerAgent] : []),
      ...Object.values(taskRouting)
        .map((r) => r.providerId)
        .filter(Boolean),
    ]),
  );
  const providerDisplayLabel = useCallback(
    (id: string) => {
      const found = providers.find((p) => p.id === id);
      if (!found) return id;
      return found.available
        ? found.displayName
        : `${found.displayName} (未就绪)`;
    },
    [providers],
  );
  const dispatcherModelOptions = getModelsForProvider(dispatcherAgent);
  const workerModelOptions = getModelsForProvider(workerAgent);

  const saveServerSettings = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateStudioSettings({
        dispatcherAgent,
        dispatcherModel,
        dispatcherEffort,
        workerAgent,
        workerModel,
        workerEffort,
        outputLanguage,
        trustLevel,
        maxAutoHealRounds,
        maxConcurrentWorkers,
        mergeAutoL0,
        mergeStrategy,
        fastPathEnabled,
        tierT1Model,
        tierT2Model,
        tierT3Model,
        dailyBudgetUsd,
        workerStallTimeoutSec,
        evolutionMode,
        taskRouting: normalizeTaskTypeRoutingConfig(taskRouting),
        modelFallbackPolicy: normalizeModelFallbackPolicy(modelFallbackPolicy),
      });
      if (res?.settings) {
        setStudioSettingsSnapshot(res.settings);
        hydrateFromStudioSettings(res.settings);
      } else {
        isSettingsDirtyRef.current = false;
        setIsSettingsDirty(false);
      }
      await refreshRuntimeAndDispatch();
      if ((res?.pendingCoordinatorSwitches?.length ?? 0) > 0) {
        setNotice(
          "设置已保存；当前正在进行的总控轮次将继续使用原模型完成，新模型将从下一轮自动生效。",
        );
      } else {
        setNotice("设置已保存并立即生效（总控与按任务类型调度配置已同步）。");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存设置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveServerSettings();
  };

  const handleQuickSaveOutputLanguage = async (nextLanguage: OutputLanguage) => {
    if (
      !can("governance_manage") ||
      savingOutputLanguage ||
      nextLanguage === outputLanguage
    ) {
      return;
    }
    const previousLanguage = outputLanguage;
    setSavingOutputLanguage(true);
    setError(null);
    setNotice(null);
    setOutputLanguage(nextLanguage);
    try {
      const res = await api.updateStudioSettings({
        outputLanguage: nextLanguage,
      });
      if (res?.settings) {
        setStudioSettingsSnapshot(res.settings);
        if (!isSettingsDirtyRef.current) {
          hydrateFromStudioSettings(res.settings);
        } else {
          setOutputLanguage(normalizeOutputLanguage(res.settings.outputLanguage));
        }
      }
      void refreshRuntimeAndDispatch();
      setNotice(
        `输出语言已切换为「${getOutputLanguageMeta(nextLanguage).label}」，后续总控与所有 Worker 输出将按此语言执行。`,
      );
    } catch (err) {
      setOutputLanguage(previousLanguage);
      setError(err instanceof Error ? err.message : "保存输出语言设置失败");
    } finally {
      setSavingOutputLanguage(false);
    }
  };

  const handleRefreshProviders = async () => {
    setRefreshingProviders(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.getRuntimeProviders(true);
      setProviders(res.providers);
      await refreshRuntimeAndDispatch();
      const onlineCount = res.providers.filter((p) => p.available).length;
      setNotice(`已重新扫描自研 ACP 订阅 CLI，共发现 ${onlineCount} 个可用执行器。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "刷新 ACP 运行时探测失败");
    } finally {
      setRefreshingProviders(false);
    }
  };

  const handleSaveRelayConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRelay(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateRelayConfig({
        enabled: relayEnabled,
        relayUrl: relayUrlInput.trim(),
        nodeId: relayNodeIdInput.trim() || undefined,
        nodeName: relayNodeNameInput.trim(),
        ...(relaySecretInput.trim()
          ? { relaySecret: relaySecretInput.trim() }
          : {}),
        allowInsecureLan: relayAllowLanInput,
      });
      applyRelayConfigToForm(res.config);
      setRelaySecretInput("");
      setPairingResult(null);
      const info = await api.getClientConnectInfo().catch(() => null);
      if (info) {
        setConnectInfo(info);
      }
      setNotice(
        res.config.enabled
          ? "中转服务器配置已保存并触发出站隧道连接。"
          : "中转服务器配置已保存（已停用外网中转）。",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存中转配置失败");
    } finally {
      setSavingRelay(false);
    }
  };

  const handleReconnectRelay = async () => {
    setReconnectingRelay(true);
    setError(null);
    setNotice(null);
    try {
      await api.reconnectRelay();
      await loadRelayConfig();
      setNotice("已触发中转隧道立即重连。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "重连中转隧道失败");
    } finally {
      setReconnectingRelay(false);
    }
  };

  const handleRotateRelayToken = async () => {
    setRotatingRelayToken(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.rotateRelayClientToken();
      applyRelayConfigToForm(res.config);
      setPairingResult(null);
      setNotice("已轮换中转访问密钥，旧手机端需使用新配对码或密钥重新接入。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "轮换中转访问密钥失败");
    } finally {
      setRotatingRelayToken(false);
    }
  };

  const handleGeneratePairingCode = async () => {
    setGeneratingPairing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createRelayPairingCode();
      setPairingResult(res);
      setNotice("已生成一次性手机配对码（5 分钟内有效，单次使用）。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成配对码失败");
    } finally {
      setGeneratingPairing(false);
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedUrl(text);
    setTimeout(() => setCopiedUrl(null), 1500);
  };

  const relayStatusSignal = (() => {
    const st = relayConfig?.status.state ?? "disabled";
    switch (st) {
      case "connected":
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "connected",
          label: "已连接",
        });
      case "connecting":
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "connecting",
          label: "连接中",
        });
      case "reconnecting":
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "reconnecting",
          label: "重连中",
        });
      case "error":
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "error",
          label: "连接异常",
        });
      case "disconnected":
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "disconnected",
          label: "已断开",
        });
      default:
        return resolveConnectionRuntimeSignal({
          kind: "relay",
          state: "disabled",
          label: "未启用",
        });
    }
  })();

  const canManage = can("governance_manage");
  const displayInitial = (user?.displayName || user?.username || "创")
    .slice(0, 1)
    .toUpperCase();
  const roleLabel =
    user?.role === "admin"
      ? "管理员"
      : user?.role === "producer"
        ? "制作人"
        : "协作者";

  const activeSectionMeta = SETTINGS_SECTION_BY_ID[section];
  const activeGroupMeta = SETTINGS_GROUP_BY_ID[activeSectionMeta.groupId];
  const isSearchMode = searchQuery.trim().length > 0;

  const renderServerSettingsSaveBar = () => {
    if (!canManage) return null;
    return (
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="submit"
          data-testid="save-studio-settings-button"
          disabled={saving}
          className="gs-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 transition"
        >
          {saving ? (
            <StudioIcon name="loader" size="sm" spin />
          ) : (
            <StudioIcon name="save" size="sm" />
          )}
          <span>保存更改</span>
        </button>
        {isSettingsDirty && studioSettings && (
          <>
            <button
              type="button"
              data-testid="discard-studio-settings-button"
              onClick={() => hydrateFromStudioSettings(studioSettings)}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium"
            >
              <span>放弃</span>
            </button>
            <span
              data-testid="settings-unsaved-indicator"
              className="text-[11px] gs-text-muted"
            >
              未保存
            </span>
          </>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="studio-settings-view"
      className="gs-settings-shell mx-auto w-full max-w-[1040px] min-w-0"
    >
      <div className="gs-settings-layout">
        {/* 左侧分组导航与搜索（3 组 9 分类，窄屏自动折叠为顶部胶囊条） */}
        <aside className="gs-settings-sidebar md:sticky md:top-0">
          <div className="relative min-w-0">
            <StudioIcon
              name="search"
              size="xs"
              tone="muted"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
            />
            <input
              type="text"
              data-testid="settings-search-input"
              aria-label="搜索设置项"
              placeholder="搜索设置…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="gs-input h-9 sm:h-8 w-full rounded-lg border pl-7 pr-7 text-base sm:text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                data-testid="settings-search-clear"
                aria-label="清空设置搜索"
                onClick={() => setSearchQuery("")}
                className="gs-icon-btn absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 gs-text-muted hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            )}
          </div>

          <nav
            aria-label="设置分类"
            className="gs-settings-nav gs-mobile-pill-rail gs-scroll-feather-x min-w-0 overflow-x-auto pb-1 md:pb-0"
          >
            {SETTINGS_GROUPS.map((group) => (
              <div
                key={group.id}
                data-testid={`settings-nav-group-${group.id}`}
                className="gs-settings-nav-group"
              >
                <div className="gs-settings-nav-group-label">{group.label}</div>
                {group.sectionIds.map((sectionId) => {
                  const item = SETTINGS_SECTION_BY_ID[sectionId];
                  const active = !isSearchMode && section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`settings-nav-${item.id}`}
                      data-active={active ? "true" : "false"}
                      aria-current={active ? "page" : undefined}
                      onClick={(e) => {
                        setSearchQuery("");
                        setSection(item.id);
                        setNotice(null);
                        setError(null);
                        e.currentTarget.scrollIntoView?.({
                          behavior: "smooth",
                          inline: "center",
                          block: "nearest",
                        });
                      }}
                      className={`flex min-h-[36px] md:min-h-0 md:w-full min-w-0 items-center gap-2.5 rounded-full md:rounded-md border px-3.5 md:px-2.5 py-2 md:py-1.5 text-left transition shrink-0 ${
                        active
                          ? "gs-nav-item-active border-[var(--gs-accent)] md:border-transparent"
                          : "gs-nav-item border-[var(--gs-border)] md:border-transparent"
                      }`}
                    >
                      <StudioIcon
                        name={item.icon}
                        size="md"
                        weight={active ? "bold" : "regular"}
                        tone={active ? "primary" : "muted"}
                      />
                      <span className="text-[13px] font-medium truncate">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        {/* 右侧设置内容区 */}
        <div className="gs-settings-content-container flex-1 min-w-0 w-full space-y-6">
          {notice && (
            <div className="gs-callout gs-callout-neutral flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs">
              <StudioIcon name="check-circle" size="sm" tone="secondary" />
              <span className="gs-text-strong font-medium">{notice}</span>
            </div>
          )}

          {error && (
            <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs">
              {error}
            </div>
          )}

          {isSearchMode ? (
            <div
              data-testid="settings-search-results"
              className="gs-view-enter space-y-4"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] pb-3">
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]">
                    搜索设置
                  </h1>
                  <p className="text-xs gs-text-muted">
                    找到 {searchMatches.length} 个匹配「{searchQuery.trim()}」的设置分区
                  </p>
                </div>
              </div>

              {searchMatches.length === 0 ? (
                <div
                  data-testid="settings-search-empty"
                  className="gs-settings-list px-4 py-8 text-center space-y-3"
                >
                  <div className="text-xs gs-text-muted">
                    未找到与「{searchQuery.trim()}」匹配的设置项
                  </div>
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
                  >
                    <StudioIcon name="close" size="xs" />
                    <span>清空搜索</span>
                  </button>
                </div>
              ) : (
                <div className="gs-settings-list">
                  {searchMatches.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      data-testid={`settings-search-result-${entry.id}`}
                      onClick={() => {
                        setSection(entry.sectionId);
                        setLocalAnchorId(entry.anchorId);
                        setSearchQuery("");
                        setNotice(null);
                        setError(null);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[var(--gs-surface-hover)]"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-[var(--gs-text-strong)]">
                            {entry.title}
                          </span>
                          <span className="gs-badge gs-badge-neutral px-2 py-0 text-[10px]">
                            {entry.groupLabel} · {entry.sectionLabel}
                          </span>
                        </div>
                        <div className="text-[11px] gs-text-muted leading-snug">
                          {entry.description}
                        </div>
                      </div>
                      <StudioIcon
                        name="chevron-right"
                        size="sm"
                        tone="muted"
                        className="shrink-0"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div key={section} className="gs-view-enter space-y-6">
              <header
                data-testid="settings-section-header"
                className="border-b border-[var(--gs-hairline)] pb-2.5 lg:pb-3.5 space-y-1"
              >
                <div className="hidden lg:block text-[11px] font-medium gs-text-muted">
                  {activeGroupMeta.label}
                </div>
                <h1
                  data-testid="settings-section-title"
                  className="hidden lg:block text-base font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]"
                >
                  {activeSectionMeta.label}
                </h1>
                <p className="text-xs gs-text-muted">
                  {activeSectionMeta.description}
                </p>
              </header>

              {isSettingsDirty &&
                canManage &&
                !SERVER_CONFIG_SETTINGS_SECTIONS.has(section) && (
                  <div
                    data-testid="settings-unsaved-banner"
                    className="gs-callout gs-callout-warning flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium text-[var(--gs-text)]">
                      您在「AI 与调度」分类中有未保存的服务端配置更改
                    </span>
                    <div className="flex items-center gap-2">
                      {studioSettings && (
                        <button
                          type="button"
                          data-testid="settings-unsaved-banner-discard"
                          onClick={() =>
                            hydrateFromStudioSettings(studioSettings)
                          }
                          className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                        >
                          放弃
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="settings-unsaved-banner-save"
                        disabled={saving}
                        onClick={() => void saveServerSettings()}
                        className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <StudioIcon
                          name={saving ? "loader" : "save"}
                          size="xs"
                          spin={saving}
                        />
                        <span>{saving ? "保存中…" : "保存更改"}</span>
                      </button>
                    </div>
                  </div>
                )}

              {section === "general" && (
                <>
                  <SettingsSection
                    id="settings-output-language-section"
                    testId="settings-language-card"
                    title="回复语言"
                    highlighted={
                      highlightedAnchor === "settings-output-language-section"
                    }
                  >
                    <SettingsRow
                      testId="settings-row-output-language"
                      label="Agent 输出语言"
                      hint="选择后立即生效，统一约束总控、后台 Worker 与盲审回复语言"
                      help={UI_HELP_COPY.outputLanguage}
                      helpTestId="settings-help-output-language"
                    >
                      <StudioSelect
                        ariaLabel="输出语言"
                        testId="settings-output-language"
                        value={outputLanguage}
                        disabled={!canManage || savingOutputLanguage}
                        onChange={(next) =>
                          void handleQuickSaveOutputLanguage(
                            normalizeOutputLanguage(next),
                          )
                        }
                        options={OUTPUT_LANGUAGE_META.map((item) => ({
                          value: item.id,
                          label: item.label,
                          hint: item.hint,
                        }))}
                        className="w-full sm:w-[196px] max-w-full min-w-0"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-workspace-section"
                    testId="settings-workspace-card"
                    title="交互与视图"
                    highlighted={
                      highlightedAnchor === "settings-workspace-section"
                    }
                  >
                    <SettingsRow
                      label="发送消息快捷键"
                      help={UI_HELP_COPY.sendShortcut}
                      className="hidden lg:flex"
                    >
                      <StudioSelect
                        ariaLabel="发送消息快捷键"
                        testId="settings-send-shortcut"
                        value={sendShortcut}
                        onChange={(next) =>
                          setSendShortcut(next as SendShortcutMode)
                        }
                        options={[
                          { value: "enter", label: "Enter 发送" },
                          {
                            value: "mod_enter",
                            label: "⌘/Ctrl + Enter 发送",
                          },
                        ]}
                        className="w-full sm:w-[190px] max-w-full min-w-0"
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="专业工程视图"
                      help={UI_HELP_COPY.proViews}
                      helpTestId="settings-help-pro-views"
                      className="hidden lg:flex"
                    >
                      <button
                        type="button"
                        role="switch"
                        aria-checked={proMode}
                        aria-label="专业工程视图"
                        data-testid="pro-mode-toggle"
                        onClick={() => setProMode(!proMode)}
                        className="inline-flex shrink-0 items-center rounded-full py-0.5 transition"
                      >
                        <span
                          className="gs-switch-track"
                          data-checked={proMode ? "true" : "false"}
                          aria-hidden="true"
                        >
                          <span className="gs-switch-thumb" />
                        </span>
                      </button>
                    </SettingsRow>

                    <SettingsRow label="待我拍板桌面提醒">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={notificationsEnabled}
                        aria-label="待我拍板桌面提醒"
                        data-testid="settings-notifications-toggle"
                        onClick={() =>
                          setNotificationsEnabled(!notificationsEnabled)
                        }
                        className="inline-flex shrink-0 items-center rounded-full py-0.5 transition"
                      >
                        <span
                          className="gs-switch-track"
                          data-checked={notificationsEnabled ? "true" : "false"}
                          aria-hidden="true"
                        >
                          <span className="gs-switch-thumb" />
                        </span>
                      </button>
                    </SettingsRow>
                  </SettingsSection>
                </>
              )}

              {section === "appearance" && (
                <>
                  <SettingsSection
                    id="settings-appearance-section"
                    testId="settings-appearance-card"
                    title="主题与调色板"
                    highlighted={
                      highlightedAnchor === "settings-appearance-section"
                    }
                    bare
                    right={
                      <>
                        <button
                          type="button"
                          data-testid="theme-toggle-button"
                          onClick={toggleTheme}
                          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                        >
                          {theme === "light" ? (
                            <>
                              <StudioIcon name="moon" size="xs" />
                              <span>深色</span>
                            </>
                          ) : (
                            <>
                              <StudioIcon name="sun" size="xs" />
                              <span>浅色</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          data-testid="settings-palette-reset-button"
                          onClick={resetPalette}
                          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                        >
                          <StudioIcon name="retry" size="xs" />
                          <span>重置</span>
                        </button>
                      </>
                    }
                  >
                    <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3">
                      {STUDIO_PALETTES.map((item) => {
                        const active = item.id === palette;
                        const swatch = item.swatches[theme];
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-testid={`settings-palette-card-${item.id}`}
                            onClick={() => setPalette(item.id)}
                            className={`gs-card-interactive group rounded-xl border p-2 text-left transition space-y-2 ${
                              active
                                ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                                : "gs-surface-subtle hover:border-[var(--gs-border-strong)]"
                            }`}
                          >
                            <div
                              className="flex h-12 overflow-hidden rounded-lg border border-[var(--gs-border)]"
                              style={{ backgroundColor: swatch.bg }}
                            >
                              <div
                                className="w-7 shrink-0 p-1.5 flex flex-col justify-between border-r border-[var(--gs-border)]"
                                style={{ backgroundColor: swatch.sidebar }}
                              >
                                <div className="space-y-1">
                                  <span
                                    className="block h-1.5 w-full rounded-sm opacity-80"
                                    style={{ backgroundColor: swatch.surface }}
                                  />
                                  <span
                                    className="block h-1 w-3.5 rounded-sm opacity-45"
                                    style={{ backgroundColor: swatch.surface }}
                                  />
                                </div>
                              </div>
                              <div className="flex-1 flex flex-col justify-between p-1.5">
                                <div
                                  className="h-2 w-2/3 rounded-sm border border-[var(--gs-border)]"
                                  style={{ backgroundColor: swatch.surface }}
                                />
                                <div
                                  className="ml-auto h-1.5 w-4 rounded-sm"
                                  style={{ backgroundColor: swatch.accent }}
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1.5 px-0.5">
                              <span className="text-xs font-medium truncate text-[var(--gs-text)]">
                                {item.name}
                              </span>
                              {active && (
                                <span className="gs-pop-in flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--gs-accent)] text-[var(--gs-accent-fg)]">
                                  <StudioIcon name="check" size="xs" />
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-typography-section"
                    testId="settings-typography-card"
                    title="字体与排版"
                    highlighted={
                      highlightedAnchor === "settings-typography-section"
                    }
                    right={
                      <button
                        type="button"
                        data-testid="settings-typography-reset-button"
                        onClick={resetTypography}
                        disabled={isDefaultStudioTypography(typography)}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-40 transition"
                      >
                        <StudioIcon name="retry" size="xs" />
                        <span>恢复默认</span>
                      </button>
                    }
                  >
                    <div
                      data-testid="settings-row-ui-font"
                      className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--gs-text)]">
                          界面字体
                        </div>
                        <div className="mt-0.5 text-[11px] gs-text-muted leading-snug">
                          导航与按钮
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
                        <StudioSelect
                          testId="settings-ui-font-select"
                          ariaLabel="界面字体"
                          value={typography.uiFont}
                          onChange={(next) =>
                            setTypography({ uiFont: next as UiFontId })
                          }
                          options={UI_FONT_PRESETS.map((p) => ({
                            value: p.id,
                            label: p.label,
                            hint: p.hint,
                            fontFamily: p.fontFamily,
                          }))}
                          className="w-full sm:w-[216px] max-w-full min-w-0"
                        />
                        <StudioSelect
                          testId="settings-ui-font-size-select"
                          ariaLabel="界面字号"
                          value={typography.uiFontSize}
                          onChange={(next) =>
                            setTypography({ uiFontSize: next as UiFontSizeId })
                          }
                          options={UI_FONT_SIZE_OPTIONS.map((o) => ({
                            value: o.value,
                            label: o.label,
                          }))}
                          tabularNums
                          className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
                        />
                      </div>
                    </div>

                    <div
                      data-testid="settings-row-chat-font"
                      className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--gs-text)]">
                          对话字体
                        </div>
                        <div className="mt-0.5 text-[11px] gs-text-muted leading-snug">
                          对话与输入框
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
                        <StudioSelect
                          testId="settings-chat-font-select"
                          ariaLabel="对话字体"
                          value={typography.chatFont}
                          onChange={(next) =>
                            setTypography({ chatFont: next as ChatFontId })
                          }
                          options={CHAT_FONT_PRESETS.map((p) => ({
                            value: p.id,
                            label: p.label,
                            hint: p.hint,
                            fontFamily: p.fontFamily,
                          }))}
                          className="w-full sm:w-[216px] max-w-full min-w-0"
                        />
                        <NumberOptionSelect
                          testId="settings-chat-font-size-select"
                          ariaLabel="对话字号"
                          value={typography.chatFontSize}
                          onChange={(next) =>
                            setTypography({ chatFontSize: next })
                          }
                          options={CHAT_FONT_SIZE_OPTIONS}
                          className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
                        />
                        <StudioSelect
                          testId="settings-chat-line-height-select"
                          ariaLabel="对话行高"
                          value={typography.chatLineHeight}
                          onChange={(next) =>
                            setTypography({
                              chatLineHeight: next as ChatLineHeightId,
                            })
                          }
                          options={CHAT_LINE_HEIGHT_OPTIONS.map((o) => ({
                            value: o.value,
                            label: o.label,
                          }))}
                          tabularNums
                          className="flex-1 sm:flex-none sm:w-[112px] max-w-full min-w-0"
                        />
                      </div>
                    </div>

                    <div
                      data-testid="settings-row-code-font"
                      className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--gs-text)]">
                          代码字体
                        </div>
                        <div className="mt-0.5 text-[11px] gs-text-muted leading-snug">
                          代码与 Diff
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
                        <StudioSelect
                          testId="settings-code-font-select"
                          ariaLabel="代码字体"
                          value={typography.codeFont}
                          onChange={(next) =>
                            setTypography({ codeFont: next as CodeFontId })
                          }
                          options={CODE_FONT_PRESETS.map((p) => ({
                            value: p.id,
                            label: p.label,
                            hint: p.hint,
                            fontFamily: p.fontFamily,
                          }))}
                          className="w-full sm:w-[216px] max-w-full min-w-0"
                        />
                        <NumberOptionSelect
                          testId="settings-code-font-size-select"
                          ariaLabel="代码字号"
                          value={typography.codeFontSize}
                          onChange={(next) =>
                            setTypography({ codeFontSize: next })
                          }
                          options={CODE_FONT_SIZE_OPTIONS}
                          className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
                        />
                        <StudioSelect
                          testId="settings-code-line-height-select"
                          ariaLabel="代码行高"
                          value={typography.codeLineHeight}
                          onChange={(next) =>
                            setTypography({
                              codeLineHeight: next as CodeLineHeightId,
                            })
                          }
                          options={CODE_LINE_HEIGHT_OPTIONS.map((o) => ({
                            value: o.value,
                            label: o.label,
                          }))}
                          tabularNums
                          className="flex-1 sm:flex-none sm:w-[112px] max-w-full min-w-0"
                        />
                      </div>
                    </div>

                    <div
                      data-testid="settings-typography-preview"
                      className="bg-[var(--gs-surface-subtle)]/35 px-4 py-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] gs-text-muted">
                        <span className="font-medium text-[var(--gs-text-secondary)]">
                          实时排版预览
                        </span>
                        <span className="truncate tabular-nums">
                          {getUiFontPreset(typography.uiFont).label} ·{" "}
                          {getChatFontPreset(typography.chatFont).label} ·{" "}
                          {getCodeFontPreset(typography.codeFont).label}
                        </span>
                      </div>

                      <div
                        data-testid="typography-preview-ui"
                        className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gs-hairline)] pt-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-[var(--gs-text-strong)] truncate">
                            界面控件与导航文案
                          </span>
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                            UI · 常规
                          </span>
                        </div>
                        <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
                          60 FPS · 14.2ms
                        </span>
                      </div>

                      <div
                        data-testid="typography-preview-chat"
                        className="gs-chat-prose border-t border-[var(--gs-hairline)] pt-2.5 text-[var(--gs-text)]"
                      >
                        GameStudio 中英文混排预览：支持{" "}
                        <code className="rounded-[5px] bg-[var(--gs-surface-subtle)] px-1.5 py-[1px] font-mono text-[0.89em] text-[var(--gs-text-strong)]">
                          chatFont
                        </code>{" "}
                        独立字号与代码等宽展示。
                      </div>

                      <div
                        data-testid="typography-preview-code"
                        className="gs-keep-dark gs-terminal overflow-hidden rounded-xl border"
                      >
                        <pre className="gs-code-block-pre font-mono whitespace-pre-wrap break-words px-3 py-2 text-[var(--gs-terminal-text)]">
                          <code>
                            {
                              "const speed = clamp(v, 0, 480);\n// 0O 1lI !== === -> =>"
                            }
                          </code>
                        </pre>
                      </div>
                    </div>
                  </SettingsSection>

                  <div className="hidden lg:block">
                    <SettingsSection
                      id="settings-layout-section"
                      testId="settings-layout-card"
                      title="侧栏默认宽度"
                      highlighted={
                        highlightedAnchor === "settings-layout-section"
                      }
                    >
                      <SettingsRow
                        label="左侧导航栏默认宽度"
                        className="hidden lg:flex"
                      >
                        <input
                          type="range"
                          aria-label="左侧导航栏默认宽度"
                          data-testid="settings-left-sidebar-width"
                          min={MIN_LEFT_SIDEBAR_WIDTH}
                          max={MAX_LEFT_SIDEBAR_WIDTH}
                          step={4}
                          value={leftSidebarWidth}
                          onChange={(e) =>
                            setLeftSidebarWidth(Number(e.target.value))
                          }
                          className="gs-range w-28"
                        />
                        <span className="w-11 text-right font-mono text-[11px] gs-text-muted tabular-nums">
                          {leftSidebarWidth}px
                        </span>
                        <button
                          type="button"
                          data-testid="settings-reset-left-sidebar-width-button"
                          onClick={resetLeftSidebarWidth}
                          disabled={
                            leftSidebarWidth === DEFAULT_LEFT_SIDEBAR_WIDTH
                          }
                          className="gs-btn-ghost h-8 rounded-lg px-2.5 text-[11px] disabled:opacity-40 transition"
                        >
                          重置
                        </button>
                      </SettingsRow>

                      <SettingsRow
                        label="右侧详情栏默认宽度"
                        className="hidden lg:flex"
                      >
                        <input
                          type="range"
                          aria-label="右侧详情栏默认宽度"
                          data-testid="settings-right-panel-width"
                          min={MIN_RIGHT_PANEL_WIDTH}
                          max={MAX_RIGHT_PANEL_WIDTH}
                          step={10}
                          value={rightPanelWidth}
                          onChange={(e) =>
                            setRightPanelWidth(Number(e.target.value))
                          }
                          className="gs-range w-28"
                        />
                        <span className="w-11 text-right font-mono text-[11px] gs-text-muted tabular-nums">
                          {rightPanelWidth}px
                        </span>
                        <button
                          type="button"
                          data-testid="settings-reset-panel-width-button"
                          onClick={resetRightPanelWidth}
                          disabled={
                            rightPanelWidth === DEFAULT_RIGHT_PANEL_WIDTH
                          }
                          className="gs-btn-ghost h-8 rounded-lg px-2.5 text-[11px] disabled:opacity-40 transition"
                        >
                          重置
                        </button>
                      </SettingsRow>
                    </SettingsSection>
                  </div>
                </>
              )}

              {section === "models" && (
                <>
                  <SettingsSection
                    id="settings-cli-providers-section"
                    testId="settings-cli-providers-card"
                    title="订阅 CLI"
                    highlighted={
                      highlightedAnchor === "settings-cli-providers-section"
                    }
                    right={
                      <button
                        type="button"
                        data-testid="settings-refresh-runtime-button"
                        disabled={refreshingProviders}
                        onClick={() => void handleRefreshProviders()}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                      >
                        {refreshingProviders ? (
                          <StudioIcon name="loader" size="xs" spin />
                        ) : (
                          <StudioIcon name="refresh" size="xs" />
                        )}
                        <span>刷新</span>
                      </button>
                    }
                  >
                    {providers.length === 0 ? (
                      <div className="px-4 py-3 text-xs gs-text-muted">
                        {runtimeStatus?.reachable
                          ? "未检测到已配置的 CLI"
                          : "正在探测可用 CLI…"}
                      </div>
                    ) : (
                      providers.map((p) => (
                        <div
                          key={p.id}
                          data-testid={`acp-provider-${p.id}`}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {p.available ? (
                              <StudioIcon name="check" size="xs" tone="muted" />
                            ) : (
                              <span className="h-1.5 w-1.5 rounded-full shrink-0 gs-dot gs-dot-warning" />
                            )}
                            <span className="font-medium text-[var(--gs-text)] truncate">
                              {p.displayName}
                            </span>
                            {p.version && (
                              <span className="font-mono text-[11px] gs-text-muted">
                                v{p.version}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {p.available &&
                              (p.supportsEffort ||
                                p.models?.some(
                                  (m) => (m.supportedEfforts?.length ?? 0) > 0,
                                )) && (
                                <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] leading-none shrink-0">
                                  支持档位
                                </span>
                              )}
                            <span
                              title={
                                p.available
                                  ? (p.resolvedPath ?? undefined)
                                  : (p.error ?? undefined)
                              }
                              className="text-[11px] gs-text-muted shrink-0 tabular-nums"
                            >
                              {p.available
                                ? `${p.models?.length ?? 0} 个模型`
                                : "未就绪"}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </SettingsSection>

                  <form onSubmit={handleSave} className="space-y-6">
                    <SettingsSection
                      id="settings-default-models-section"
                      testId="settings-default-models-card"
                      title="默认模型"
                      help={UI_HELP_COPY.defaultModels}
                      highlighted={
                        highlightedAnchor === "settings-default-models-section"
                      }
                    >
                      <div className="gs-model-matrix-head gs-model-matrix-row-default">
                        <span>角色</span>
                        <div className="gs-model-matrix-fields gs-model-matrix-fields-default">
                          <span>CLI</span>
                          <span>模型</span>
                          <span>档位</span>
                        </div>
                      </div>

                      {(() => {
                        const dispView = resolveModelAndEffortView(
                          dispatcherAgent,
                          dispatcherModel,
                          dispatcherEffort,
                        );
                        const workerView = resolveModelAndEffortView(
                          workerAgent,
                          workerModel,
                          workerEffort,
                        );
                        return (
                          <>
                            <div className="gs-model-matrix-row gs-model-matrix-row-default">
                              <div className="gs-model-row-title">
                                <span className="font-medium text-[var(--gs-text)]">
                                  总控
                                </span>
                                <span className="text-[11px] gs-text-muted">
                                  全局调度
                                </span>
                              </div>
                              <div className="gs-model-matrix-fields gs-model-matrix-fields-default">
                                <div className="gs-model-field gs-model-field-cli">
                                  <span className="gs-model-field-label">CLI</span>
                                  <StudioSelect
                                    ariaLabel="总控 CLI"
                                    testId="settings-dispatcher-agent"
                                    value={dispatcherAgent}
                                    disabled={!canManage}
                                    onChange={(nextProvider) => {
                                      markSettingsDirty();
                                      if (
                                        shouldClearIncompatibleModel(
                                          dispView.displayModelId,
                                          dispatcherAgent,
                                          nextProvider,
                                        )
                                      ) {
                                        setDispatcherModel("");
                                        setDispatcherEffort("");
                                      } else {
                                        setDispatcherEffort((prev) =>
                                          reconcileEffortForModel(
                                            prev,
                                            nextProvider,
                                            dispView.displayModelId,
                                          ),
                                        );
                                      }
                                      setDispatcherAgent(nextProvider);
                                    }}
                                    options={knownAgentIds.map((id) => ({
                                      value: id,
                                      label: providerDisplayLabel(id),
                                    }))}
                                    className="w-full min-w-0"
                                  />
                                </div>
                                <div className="gs-model-field gs-model-field-model">
                                  <span className="gs-model-field-label">模型</span>
                                  <ModelSelect
                                    testId="settings-dispatcher-model"
                                    ariaLabel="总控模型"
                                    value={dispView.displayModelId}
                                    models={dispatcherModelOptions}
                                    emptyLabel="CLI 默认"
                                    defaultModelHint={dispView.defaultModelHint}
                                    disabled={!canManage}
                                    onChange={(nextModel) => {
                                      markSettingsDirty();
                                      setDispatcherModel(nextModel);
                                      setDispatcherEffort(
                                        reconcileEffortForModel(
                                          dispView.displayEffort,
                                          dispatcherAgent,
                                          nextModel,
                                        ),
                                      );
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>
                                <div className="gs-model-field gs-model-field-effort">
                                  <span className="gs-model-field-label">档位</span>
                                  <ModelEffortSelect
                                    testId="settings-dispatcher-effort"
                                    ariaLabel="总控模型档位"
                                    value={dispView.displayEffort}
                                    supportedEfforts={dispView.supportedEfforts}
                                    defaultEffort={dispView.defaultEffort}
                                    isModelExplicitlyUnsupported={
                                      dispView.isModelExplicitlyUnsupported
                                    }
                                    emptyLabel="默认"
                                    disabled={!canManage}
                                    onChange={(nextEffort) => {
                                      markSettingsDirty();
                                      if (
                                        dispatcherModel !==
                                        dispView.displayModelId
                                      ) {
                                        setDispatcherModel(
                                          dispView.displayModelId,
                                        );
                                      }
                                      setDispatcherEffort(nextEffort);
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="gs-model-matrix-row gs-model-matrix-row-default">
                              <div className="gs-model-row-title">
                                <span className="font-medium text-[var(--gs-text)]">
                                  默认 Worker
                                </span>
                                <span className="text-[11px] gs-text-muted">
                                  后台执行
                                </span>
                              </div>
                              <div className="gs-model-matrix-fields gs-model-matrix-fields-default">
                                <div className="gs-model-field gs-model-field-cli">
                                  <span className="gs-model-field-label">CLI</span>
                                  <StudioSelect
                                    ariaLabel="默认 Worker CLI"
                                    testId="settings-worker-agent"
                                    value={workerAgent}
                                    disabled={!canManage}
                                    onChange={(nextProvider) => {
                                      markSettingsDirty();
                                      if (
                                        shouldClearIncompatibleModel(
                                          workerView.displayModelId,
                                          workerAgent,
                                          nextProvider,
                                        )
                                      ) {
                                        setWorkerModel("");
                                        setWorkerEffort("");
                                      } else {
                                        setWorkerEffort((prev) =>
                                          reconcileEffortForModel(
                                            prev,
                                            nextProvider,
                                            workerView.displayModelId,
                                          ),
                                        );
                                      }
                                      setWorkerAgent(nextProvider);
                                    }}
                                    options={knownAgentIds.map((id) => ({
                                      value: id,
                                      label: providerDisplayLabel(id),
                                    }))}
                                    className="w-full min-w-0"
                                  />
                                </div>
                                <div className="gs-model-field gs-model-field-model">
                                  <span className="gs-model-field-label">模型</span>
                                  <ModelSelect
                                    testId="settings-worker-model"
                                    ariaLabel="默认 Worker 模型"
                                    value={workerView.displayModelId}
                                    models={workerModelOptions}
                                    emptyLabel="CLI 默认"
                                    defaultModelHint={workerView.defaultModelHint}
                                    disabled={!canManage}
                                    onChange={(nextModel) => {
                                      markSettingsDirty();
                                      setWorkerModel(nextModel);
                                      setWorkerEffort(
                                        reconcileEffortForModel(
                                          workerView.displayEffort,
                                          workerAgent,
                                          nextModel,
                                        ),
                                      );
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>
                                <div className="gs-model-field gs-model-field-effort">
                                  <span className="gs-model-field-label">档位</span>
                                  <ModelEffortSelect
                                    testId="settings-worker-effort"
                                    ariaLabel="默认 Worker 模型档位"
                                    value={workerView.displayEffort}
                                    supportedEfforts={workerView.supportedEfforts}
                                    defaultEffort={workerView.defaultEffort}
                                    isModelExplicitlyUnsupported={
                                      workerView.isModelExplicitlyUnsupported
                                    }
                                    emptyLabel="默认"
                                    disabled={!canManage}
                                    onChange={(nextEffort) => {
                                      markSettingsDirty();
                                      if (
                                        workerModel !== workerView.displayModelId
                                      ) {
                                        setWorkerModel(workerView.displayModelId);
                                      }
                                      setWorkerEffort(nextEffort);
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>
                              </div>
                            </div>
                          </>
                        );
                      })()}
                    </SettingsSection>

                    <SettingsSection
                      id="settings-task-routing-section"
                      testId="settings-task-routing-card"
                      title="按岗位分配"
                      help={UI_HELP_COPY.taskRouting}
                      highlighted={
                        highlightedAnchor === "settings-task-routing-section"
                      }
                    >
                      <div className="gs-model-matrix-head gs-model-matrix-row-routing">
                        <span>研发岗位</span>
                        <div className="gs-model-matrix-fields gs-model-matrix-fields-routing">
                          <span>CLI</span>
                          <span>模型</span>
                          <span>档位</span>
                        </div>
                        <span className="text-right pr-2">备选</span>
                      </div>

                      {SCHEDULING_TASK_TYPE_META.map((meta) => {
                        const rule = taskRouting[meta.id] ?? {
                          enabled: true,
                          providerId: "",
                          modelId: "",
                        };
                        const effectiveProviderForRow =
                          rule.providerId.trim() || workerAgent;
                        const rowModelOptions = getModelsForProvider(
                          effectiveProviderForRow,
                        );
                        const rowView = resolveModelAndEffortView(
                          effectiveProviderForRow,
                          rule.modelId,
                          rule.effort,
                          workerAgent,
                          workerModel,
                        );
                        const rowFallbacks = rule.fallbacks ?? [];
                        const isExpanded =
                          Boolean(expandedTaskFallbacks[meta.id]) ||
                          rowFallbacks.length > 0;
                        return (
                          <div
                            key={meta.id}
                            data-testid={`settings-task-routing-row-${meta.id}`}
                            className="px-3.5 py-2.5 sm:px-4 space-y-2 text-xs"
                          >
                            <div className="gs-model-matrix-row gs-model-matrix-row-routing gs-model-matrix-row-inner">
                              <div className="flex items-center justify-between gap-2 min-w-0 gs-model-routing-head-cell">
                                <div className="flex items-center gap-2.5 min-w-0 shrink-0">
                                  <SettingsSwitch
                                    testId={`settings-task-routing-enabled-${meta.id}`}
                                    ariaLabel={`启用${meta.label}路由`}
                                    checked={rule.enabled}
                                    disabled={!canManage}
                                    onChange={(checked) => {
                                      markSettingsDirty();
                                      setTaskRouting((prev) => ({
                                        ...prev,
                                        [meta.id]: {
                                          ...prev[meta.id],
                                          enabled: checked,
                                        },
                                      }));
                                    }}
                                  />
                                  <span
                                    title={`${meta.label} — ${meta.description}`}
                                    className="font-medium text-[var(--gs-text)] whitespace-nowrap"
                                  >
                                    {meta.shortLabel}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTaskFallbacks((prev) => ({
                                      ...prev,
                                      [meta.id]: !isExpanded,
                                    }))
                                  }
                                  className="gs-model-fallback-btn-inline inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)] transition shrink-0"
                                >
                                  <StudioIcon
                                    name={
                                      isExpanded
                                        ? "chevron-down"
                                        : "chevron-right"
                                    }
                                    size="xs"
                                  />
                                  <span>
                                    备选
                                    {rowFallbacks.length > 0
                                      ? ` · ${rowFallbacks.length}`
                                      : ""}
                                  </span>
                                </button>
                              </div>

                              <div className="gs-model-matrix-fields gs-model-matrix-fields-routing">
                                <div className="gs-model-field gs-model-field-cli">
                                  <span className="gs-model-field-label">CLI</span>
                                  <StudioSelect
                                    testId={`settings-task-routing-provider-${meta.id}`}
                                    ariaLabel={`${meta.label} CLI`}
                                    value={rule.providerId}
                                    disabled={!canManage || !rule.enabled}
                                    onChange={(nextProvider) => {
                                      const prevEffective =
                                        rule.providerId.trim() || workerAgent;
                                      const nextEffective =
                                        nextProvider.trim() || workerAgent;
                                      const incompatible =
                                        shouldClearIncompatibleModel(
                                          rowView.displayModelId,
                                          prevEffective,
                                          nextEffective,
                                        );
                                      const nextModel = incompatible
                                        ? ""
                                        : rowView.displayModelId;
                                      const nextEffort = incompatible
                                        ? ""
                                        : reconcileEffortForModel(
                                            rowView.displayEffort,
                                            nextEffective,
                                            nextModel,
                                          );
                                      markSettingsDirty();
                                      setTaskRouting((prev) => {
                                        const cur = {
                                          ...prev[meta.id],
                                          providerId: nextProvider,
                                          modelId: nextModel,
                                        };
                                        if (nextEffort) {
                                          cur.effort = nextEffort;
                                        } else {
                                          delete cur.effort;
                                        }
                                        return { ...prev, [meta.id]: cur };
                                      });
                                    }}
                                    options={[
                                      { value: "", label: "跟随默认" },
                                      ...knownAgentIds.map((id) => ({
                                        value: id,
                                        label: providerDisplayLabel(id),
                                      })),
                                    ]}
                                    className="w-full min-w-0"
                                  />
                                </div>

                                <div className="gs-model-field gs-model-field-model">
                                  <span className="gs-model-field-label">模型</span>
                                  <ModelSelect
                                    testId={`settings-task-routing-model-${meta.id}`}
                                    ariaLabel={`${meta.label} 模型`}
                                    value={rowView.displayModelId}
                                    models={rowModelOptions}
                                    emptyLabel="跟随默认"
                                    defaultModelHint={rowView.defaultModelHint}
                                    disabled={!canManage || !rule.enabled}
                                    onChange={(val) => {
                                      const nextEffort = reconcileEffortForModel(
                                        rowView.displayEffort,
                                        effectiveProviderForRow,
                                        val,
                                      );
                                      markSettingsDirty();
                                      setTaskRouting((prev) => {
                                        const cur = {
                                          ...prev[meta.id],
                                          modelId: val,
                                        };
                                        if (nextEffort) {
                                          cur.effort = nextEffort;
                                        } else {
                                          delete cur.effort;
                                        }
                                        return { ...prev, [meta.id]: cur };
                                      });
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>

                                <div className="gs-model-field gs-model-field-effort">
                                  <span className="gs-model-field-label">档位</span>
                                  <ModelEffortSelect
                                    testId={`settings-task-routing-effort-${meta.id}`}
                                    ariaLabel={`${meta.label} 模型档位`}
                                    value={rowView.displayEffort}
                                    supportedEfforts={rowView.supportedEfforts}
                                    defaultEffort={rowView.defaultEffort}
                                    isModelExplicitlyUnsupported={
                                      rowView.isModelExplicitlyUnsupported
                                    }
                                    emptyLabel="跟随默认"
                                    disabled={!canManage || !rule.enabled}
                                    onChange={(nextEffort) => {
                                      markSettingsDirty();
                                      setTaskRouting((prev) => {
                                        const cur = {
                                          ...prev[meta.id],
                                          modelId: rowView.displayModelId,
                                        };
                                        if (nextEffort) {
                                          cur.effort = nextEffort;
                                        } else {
                                          delete cur.effort;
                                        }
                                        return { ...prev, [meta.id]: cur };
                                      });
                                    }}
                                    className="w-full min-w-0"
                                  />
                                </div>
                              </div>

                              <div className="gs-model-fallback-btn-col flex items-center justify-end">
                                <button
                                  type="button"
                                  data-testid={`settings-task-routing-fallbacks-toggle-${meta.id}`}
                                  onClick={() =>
                                    setExpandedTaskFallbacks((prev) => ({
                                      ...prev,
                                      [meta.id]: !isExpanded,
                                    }))
                                  }
                                  className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)] transition whitespace-nowrap"
                                >
                                  <StudioIcon
                                    name={
                                      isExpanded
                                        ? "chevron-down"
                                        : "chevron-right"
                                    }
                                    size="xs"
                                  />
                                  <span>
                                    备选
                                    {rowFallbacks.length > 0
                                      ? ` · ${rowFallbacks.length}`
                                      : ""}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="gs-model-fallback-panel space-y-1.5 pt-1">
                                {rowFallbacks.map((fb, idx) => {
                                  const fbModels = getModelsForProvider(
                                    fb.providerId,
                                  );
                                  const fbView = resolveModelAndEffortView(
                                    fb.providerId,
                                    fb.modelId,
                                    fb.effort,
                                  );
                                  const fbTier = fbView.displayModelId
                                    ? inferModelCapabilityTier(
                                        fbView.displayModelId,
                                      )
                                    : null;
                                  const isWeakForTask = Boolean(
                                    fbTier &&
                                      (fbTier === "free" ||
                                        compareCapabilityTiers(
                                          fbTier,
                                          meta.recommendedTier,
                                        ) < 0),
                                  );
                                  return (
                                    <div
                                      key={`${meta.id}-fb-${idx}`}
                                      className="gs-model-fallback-row"
                                    >
                                      <span className="text-[10.5px] gs-text-muted w-5 shrink-0 tabular-nums">
                                        #{idx + 1}
                                      </span>
                                      <div className="gs-model-matrix-fields gs-model-matrix-fields-fallback">
                                        <div className="gs-model-field gs-model-field-cli">
                                          <span className="gs-model-field-label">
                                            CLI
                                          </span>
                                          <StudioSelect
                                            testId={`settings-task-routing-fallback-provider-${meta.id}-${idx}`}
                                            ariaLabel={`${meta.label} 备选 ${idx + 1} CLI`}
                                            value={fb.providerId}
                                            disabled={!canManage || !rule.enabled}
                                            size="sm"
                                            onChange={(nextProv) => {
                                              const incompatible =
                                                shouldClearIncompatibleModel(
                                                  fbView.displayModelId,
                                                  fb.providerId,
                                                  nextProv,
                                                );
                                              const nextModel = incompatible
                                                ? ""
                                                : fbView.displayModelId;
                                              const nextEffort = incompatible
                                                ? ""
                                                : reconcileEffortForModel(
                                                    fbView.displayEffort,
                                                    nextProv,
                                                    nextModel,
                                                  );
                                              markSettingsDirty();
                                              setTaskRouting((prev) => {
                                                const list = [
                                                  ...(prev[meta.id]?.fallbacks ??
                                                    []),
                                                ];
                                                const entry = {
                                                  ...list[idx]!,
                                                  providerId: nextProv,
                                                  modelId: nextModel,
                                                };
                                                if (nextEffort) {
                                                  entry.effort = nextEffort;
                                                } else {
                                                  delete entry.effort;
                                                }
                                                list[idx] = entry;
                                                return {
                                                  ...prev,
                                                  [meta.id]: {
                                                    ...prev[meta.id],
                                                    fallbacks: list,
                                                  },
                                                };
                                              });
                                            }}
                                            options={knownAgentIds.map((id) => ({
                                              value: id,
                                              label: providerDisplayLabel(id),
                                            }))}
                                            className="w-full min-w-0"
                                          />
                                        </div>
                                        <div className="gs-model-field gs-model-field-model">
                                          <span className="gs-model-field-label">
                                            模型
                                          </span>
                                          <ModelSelect
                                            testId={`settings-task-routing-fallback-model-${meta.id}-${idx}`}
                                            ariaLabel={`${meta.label} 备选 ${idx + 1} 模型`}
                                            value={fbView.displayModelId}
                                            models={fbModels}
                                            emptyLabel="选择备选模型"
                                            defaultModelHint={
                                              fbView.defaultModelHint
                                            }
                                            disabled={!canManage || !rule.enabled}
                                            size="sm"
                                            onChange={(val) => {
                                              const nextEffort =
                                                reconcileEffortForModel(
                                                  fbView.displayEffort,
                                                  fb.providerId,
                                                  val,
                                                );
                                              markSettingsDirty();
                                              setTaskRouting((prev) => {
                                                const list = [
                                                  ...(prev[meta.id]?.fallbacks ??
                                                    []),
                                                ];
                                                const entry = {
                                                  ...list[idx]!,
                                                  modelId: val,
                                                };
                                                if (nextEffort) {
                                                  entry.effort = nextEffort;
                                                } else {
                                                  delete entry.effort;
                                                }
                                                list[idx] = entry;
                                                return {
                                                  ...prev,
                                                  [meta.id]: {
                                                    ...prev[meta.id],
                                                    fallbacks: list,
                                                  },
                                                };
                                              });
                                            }}
                                            className="w-full min-w-0"
                                          />
                                        </div>
                                        <div className="gs-model-field gs-model-field-effort">
                                          <span className="gs-model-field-label">
                                            档位
                                          </span>
                                          <ModelEffortSelect
                                            testId={`settings-task-routing-fallback-effort-${meta.id}-${idx}`}
                                            ariaLabel={`${meta.label} 备选 ${idx + 1} 模型档位`}
                                            value={fbView.displayEffort}
                                            supportedEfforts={
                                              fbView.supportedEfforts
                                            }
                                            defaultEffort={fbView.defaultEffort}
                                            isModelExplicitlyUnsupported={
                                              fbView.isModelExplicitlyUnsupported
                                            }
                                            emptyLabel="默认"
                                            disabled={!canManage || !rule.enabled}
                                            size="sm"
                                            onChange={(nextEffort) => {
                                              markSettingsDirty();
                                              setTaskRouting((prev) => {
                                                const list = [
                                                  ...(prev[meta.id]?.fallbacks ??
                                                    []),
                                                ];
                                                const entry = {
                                                  ...list[idx]!,
                                                  modelId: fbView.displayModelId,
                                                };
                                                if (nextEffort) {
                                                  entry.effort = nextEffort;
                                                } else {
                                                  delete entry.effort;
                                                }
                                                list[idx] = entry;
                                                return {
                                                  ...prev,
                                                  [meta.id]: {
                                                    ...prev[meta.id],
                                                    fallbacks: list,
                                                  },
                                                };
                                              });
                                            }}
                                            className="w-full min-w-0"
                                          />
                                        </div>
                                      </div>
                                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                                        {isWeakForTask && (
                                          <span
                                            data-testid={`settings-task-routing-fallback-weak-warn-${meta.id}-${idx}`}
                                            className="gs-badge gs-badge-warning text-[10px] shrink-0"
                                          >
                                            低于底线
                                          </span>
                                        )}
                                        {canManage && (
                                          <button
                                            type="button"
                                            aria-label="删除备选模型"
                                            onClick={() => {
                                              markSettingsDirty();
                                              setTaskRouting((prev) => {
                                                const nextList = (
                                                  prev[meta.id]?.fallbacks ?? []
                                                ).filter((_, j) => j !== idx);
                                                return {
                                                  ...prev,
                                                  [meta.id]: {
                                                    ...prev[meta.id],
                                                    fallbacks:
                                                      nextList.length > 0
                                                        ? nextList
                                                        : undefined,
                                                  },
                                                };
                                              });
                                            }}
                                            className="gs-icon-btn rounded-md p-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                                          >
                                            <StudioIcon name="close" size="xs" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                                {canManage && (
                                  <button
                                    type="button"
                                    data-testid={`settings-task-routing-fallback-add-${meta.id}`}
                                    disabled={
                                      !rule.enabled || rowFallbacks.length >= 6
                                    }
                                    onClick={() => {
                                      const defaultProv =
                                        knownAgentIds.find(
                                          (id) =>
                                            id !== effectiveProviderForRow,
                                        ) ?? effectiveProviderForRow;
                                      markSettingsDirty();
                                      setTaskRouting((prev) => {
                                        const cur = prev[meta.id] ?? {
                                          enabled: true,
                                          providerId: "",
                                          modelId: "",
                                        };
                                        const existing = cur.fallbacks ?? [];
                                        return {
                                          ...prev,
                                          [meta.id]: {
                                            ...cur,
                                            fallbacks: [
                                              ...existing,
                                              {
                                                providerId: defaultProv,
                                                modelId: "",
                                              },
                                            ],
                                          },
                                        };
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium gs-text-muted hover:text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)] disabled:opacity-40 transition"
                                  >
                                    + 添加备选
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </SettingsSection>

                    {renderServerSettingsSaveBar()}
                  </form>
                </>
              )}

              {section === "dispatch" && (
                <form onSubmit={handleSave} className="space-y-6">
                  <SettingsSection
                    id="settings-execution-section"
                    testId="settings-execution-card"
                    title="执行与容错"
                    highlighted={
                      highlightedAnchor === "settings-execution-section"
                    }
                  >
                    <SettingsRow
                      label="信任模式"
                      help={UI_HELP_COPY.trustMode}
                      helpTestId="settings-help-trust-mode"
                    >
                      <StudioSelect
                        ariaLabel="信任模式"
                        testId="settings-trust-level"
                        value={trustLevel}
                        disabled={!canManage}
                        onChange={(val) => {
                          markSettingsDirty();
                          setTrustLevel(val as TrustLevel);
                        }}
                        options={[
                          { value: "confirm_every_step", label: "步步确认" },
                          {
                            value: "key_decisions",
                            label: "关键决策询问（推荐）",
                          },
                          { value: "full_auto", label: "全自动" },
                        ]}
                        className="w-full sm:w-[196px] max-w-full min-w-0"
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="快路径调度"
                      help={UI_HELP_COPY.fastPath}
                      helpTestId="settings-help-fast-path"
                    >
                      <SettingsSwitch
                        testId="settings-fast-path-toggle"
                        ariaLabel="快路径调度"
                        checked={fastPathEnabled}
                        disabled={!canManage}
                        onChange={(checked) => {
                          markSettingsDirty();
                          setFastPathEnabled(checked);
                        }}
                      />
                    </SettingsRow>

                    <SettingsRow label="最大并发">
                      <NumberOptionSelect
                        testId="settings-max-concurrent-workers"
                        ariaLabel="最大并发 Worker 数"
                        value={maxConcurrentWorkers}
                        disabled={!canManage}
                        options={WORKER_CONCURRENCY_OPTIONS}
                        onChange={(nextVal) => {
                          markSettingsDirty();
                          setMaxConcurrentWorkers(
                            Math.min(16, Math.max(1, nextVal)),
                          );
                        }}
                        className="w-[140px] max-w-full"
                      />
                    </SettingsRow>

                    <SettingsRow label="失败重试" help={UI_HELP_COPY.autoHeal}>
                      <NumberOptionSelect
                        ariaLabel="失败自动重试次数"
                        value={maxAutoHealRounds}
                        disabled={!canManage}
                        options={AUTO_HEAL_ROUND_OPTIONS}
                        onChange={(nextVal) => {
                          markSettingsDirty();
                          setMaxAutoHealRounds(
                            Math.min(10, Math.max(0, nextVal)),
                          );
                        }}
                        className="w-[140px] max-w-full"
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="卡死超时"
                      help={UI_HELP_COPY.stallTimeout}
                    >
                      <NumberOptionSelect
                        ariaLabel="Worker 卡死探活超时"
                        value={workerStallTimeoutSec}
                        disabled={!canManage}
                        options={STALL_TIMEOUT_OPTIONS}
                        onChange={(nextVal) => {
                          markSettingsDirty();
                          setWorkerStallTimeoutSec(
                            Math.max(60, nextVal || 900),
                          );
                        }}
                        className="w-full sm:w-[170px] max-w-full min-w-0"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-collaboration-section"
                    testId="settings-collaboration-card"
                    title="跨 CLI 协作"
                    help={UI_HELP_COPY.crossCliCollab}
                    highlighted={
                      highlightedAnchor === "settings-collaboration-section"
                    }
                  >
                    <SettingsRow
                      label="跨 CLI 只读会诊"
                      help={UI_HELP_COPY.crossCliConsult}
                    >
                      <SettingsSwitch
                        testId="settings-failover-consult-enabled"
                        ariaLabel="跨 CLI 只读会诊"
                        checked={modelFallbackPolicy.crossCliConsultEnabled}
                        disabled={!canManage}
                        onChange={(checked) => {
                          markSettingsDirty();
                          setModelFallbackPolicy((prev) => ({
                            ...prev,
                            crossCliConsultEnabled: checked,
                          }));
                        }}
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="阶段专家接棒"
                      help={UI_HELP_COPY.crossCliDelegate}
                    >
                      <SettingsSwitch
                        testId="settings-failover-delegate-enabled"
                        ariaLabel="阶段专家接棒"
                        checked={modelFallbackPolicy.crossCliDelegateEnabled}
                        disabled={!canManage}
                        onChange={(checked) => {
                          markSettingsDirty();
                          setModelFallbackPolicy((prev) => ({
                            ...prev,
                            crossCliDelegateEnabled: checked,
                          }));
                        }}
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="合并前异构盲审"
                      help={UI_HELP_COPY.preMergeReviewMode}
                    >
                      <StudioSelect
                        ariaLabel="合并前异构盲审"
                        testId="settings-failover-pre-merge-review-mode"
                        value={modelFallbackPolicy.preMergeReviewMode ?? "graded"}
                        disabled={!canManage}
                        onChange={(val) => {
                          markSettingsDirty();
                          const nextMode: PreMergeReviewMode =
                            val === "all" || val === "off" ? val : "graded";
                          setModelFallbackPolicy((prev) => ({
                            ...prev,
                            preMergeReviewMode: nextMode,
                            autoPreMergeReviewEnabled: nextMode !== "off",
                          }));
                        }}
                        options={[
                          { value: "graded", label: "分级智能盲审（推荐）" },
                          { value: "all", label: "全量盲审" },
                          { value: "off", label: "关闭" },
                        ]}
                        className="w-full sm:w-[196px] max-w-full min-w-0"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-merge-section"
                    testId="settings-merge-card"
                    title="代码合入"
                    highlighted={highlightedAnchor === "settings-merge-section"}
                  >
                    <SettingsRow
                      label="合入方式"
                      help={UI_HELP_COPY.mergeStrategy}
                    >
                      <StudioSelect
                        ariaLabel="合入方式"
                        testId="settings-merge-strategy"
                        value={mergeStrategy}
                        disabled={!canManage}
                        onChange={(val) => {
                          markSettingsDirty();
                          setMergeStrategy(val === "squash" ? "squash" : "no_ff");
                        }}
                        options={[
                          { value: "no_ff", label: "保留分支历史（推荐）" },
                          { value: "squash", label: "压缩单次提交" },
                        ]}
                        className="w-full sm:w-[196px] max-w-full min-w-0"
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="零冲突自动合入"
                      help={UI_HELP_COPY.autoMerge}
                      helpTestId="settings-help-auto-merge"
                    >
                      <SettingsSwitch
                        testId="settings-merge-auto-l0"
                        ariaLabel="零冲突自动合入"
                        checked={mergeAutoL0}
                        disabled={!canManage}
                        onChange={(checked) => {
                          markSettingsDirty();
                          setMergeAutoL0(checked);
                        }}
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-evolution-section"
                    testId="settings-evolution-card"
                    title="系统自进化"
                    highlighted={
                      highlightedAnchor === "settings-evolution-section"
                    }
                  >
                    <SettingsRow
                      label="自进化策略"
                      help={UI_HELP_COPY.evolutionMode}
                      helpTestId="settings-help-evolution-mode"
                    >
                      <StudioSelect
                        ariaLabel="自进化策略"
                        testId="settings-evolution-mode"
                        value={evolutionMode}
                        disabled={!canManage}
                        onChange={(val) => {
                          markSettingsDirty();
                          setEvolutionMode(
                            val as "off" | "approval_required" | "auto_project",
                          );
                        }}
                        options={[
                          {
                            value: "approval_required",
                            label: "全部需批准（推荐）",
                          },
                          {
                            value: "auto_project",
                            label: "项目级自动生效",
                          },
                          { value: "off", label: "仅手动复盘" },
                        ]}
                        className="w-full sm:w-[196px] max-w-full min-w-0"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-taste-profile-section"
                    testId="settings-taste-profile-card"
                    title="工作室品味与软偏好（Taste Profile）"
                    help={UI_HELP_COPY.studioTasteProfile}
                    highlighted={
                      highlightedAnchor === "settings-taste-profile-section"
                    }
                  >
                    <div className="px-4 py-3 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StudioSelect
                          ariaLabel="品味类别"
                          testId="settings-taste-category-select"
                          value={newTasteCategory}
                          disabled={!canManage || savingTasteItem}
                          onChange={(val) =>
                            setNewTasteCategory(val as TasteProfileCategory)
                          }
                          options={[
                            { value: "aesthetic", label: "审美" },
                            { value: "interaction", label: "交互" },
                            { value: "architecture", label: "架构" },
                            { value: "workflow", label: "工作流" },
                            { value: "guard", label: "边界保护" },
                          ]}
                          className="w-28 shrink-0"
                        />
                        <input
                          type="text"
                          data-testid="settings-taste-rule-input"
                          value={newTasteRule}
                          disabled={!canManage || savingTasteItem}
                          onChange={(e) => setNewTasteRule(e.target.value)}
                          onKeyDown={async (e) => {
                            if (
                              e.key === "Enter" &&
                              newTasteRule.trim() &&
                              typeof api.addStudioTasteItem === "function"
                            ) {
                              e.preventDefault();
                              setSavingTasteItem(true);
                              try {
                                const res = await api.addStudioTasteItem({
                                  category: newTasteCategory,
                                  rule: newTasteRule.trim(),
                                });
                                setStudioTasteProfile(res.profile);
                                setNewTasteRule("");
                              } finally {
                                setSavingTasteItem(false);
                              }
                            }
                          }}
                          placeholder="新增一条跨项目审美/工程习惯偏好（上限 15 条）…"
                          className="gs-input flex-1 min-w-[200px] h-8 px-2.5 text-xs"
                        />
                        <button
                          type="button"
                          data-testid="settings-taste-rule-add-btn"
                          disabled={
                            !canManage || savingTasteItem || !newTasteRule.trim()
                          }
                          onClick={async () => {
                            if (
                              !newTasteRule.trim() ||
                              typeof api.addStudioTasteItem !== "function"
                            ) {
                              return;
                            }
                            setSavingTasteItem(true);
                            try {
                              const res = await api.addStudioTasteItem({
                                category: newTasteCategory,
                                rule: newTasteRule.trim(),
                              });
                              setStudioTasteProfile(res.profile);
                              setNewTasteRule("");
                            } finally {
                              setSavingTasteItem(false);
                            }
                          }}
                          className="gs-btn-ghost inline-flex h-8 shrink-0 items-center rounded-lg border px-2.5 text-xs font-medium disabled:opacity-40"
                        >
                          添加
                        </button>
                      </div>

                      {(studioTasteProfile?.items ?? []).length === 0 ? (
                        <div className="text-[11.5px] gs-text-muted">
                          暂未添加工作室级品味条款；新增后将自动注入所有项目的方案探索与交付审查提示中。
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--gs-hairline)]">
                          {(studioTasteProfile?.items ?? []).map((item) => (
                            <div
                              key={item.id}
                              data-testid={`settings-taste-item-${item.id}`}
                              className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                            >
                              <div className="min-w-0 flex-1 flex items-center gap-2">
                                <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                                  {item.category}
                                </span>
                                <span className="truncate text-[var(--gs-text)]">
                                  {item.rule}
                                </span>
                              </div>
                              <button
                                type="button"
                                data-testid={`settings-taste-delete-${item.id}`}
                                disabled={!canManage || savingTasteItem}
                                onClick={async () => {
                                  if (
                                    typeof api.deleteStudioTasteItem !== "function"
                                  ) {
                                    return;
                                  }
                                  setSavingTasteItem(true);
                                  try {
                                    const res = await api.deleteStudioTasteItem(
                                      item.id,
                                    );
                                    setStudioTasteProfile(res.profile);
                                  } finally {
                                    setSavingTasteItem(false);
                                  }
                                }}
                                className="gs-btn-ghost shrink-0 rounded-md border px-2 py-0.5 text-[11px] gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-40"
                              >
                                移除
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </SettingsSection>

                  {renderServerSettingsSaveBar()}
                </form>
              )}

              {section === "quotas" && (
                <>
                  <SettingsSection
                    id="subscription-quota-config"
                    testId="settings-subscription-quotas-card"
                    title="订阅额度"
                    help={UI_HELP_COPY.subscriptionQuota}
                    highlighted={
                      highlightedAnchor === "subscription-quota-config"
                    }
                  >
                    {(
                      subscriptionUsage?.items.filter(
                        (i) => i.kind === "provider",
                      ) ?? []
                    ).length === 0 ? (
                      <div className="px-4 py-3 text-xs gs-text-muted">
                        暂无已启用的订阅提供方
                      </div>
                    ) : (
                      (
                        subscriptionUsage?.items.filter(
                          (i) => i.kind === "provider",
                        ) ?? []
                      ).map((item) => {
                        const draft = quotaDrafts[item.providerId] ?? {
                          planLabel: item.planLabel ?? "",
                          quotaUnit:
                            item.quota.unit && item.quota.unit !== "percent"
                              ? item.quota.unit
                              : "usd",
                          quotaLimit:
                            item.quota.source === "local_budget" &&
                            item.quota.limit !== null &&
                            item.quota.limit > 0
                              ? String(item.quota.limit)
                              : "",
                          resetCycle: item.quota.resetCycle,
                        };
                        const isSavingThis =
                          savingQuotaProviderId === item.providerId;
                        const remainingPct = getRemainingPercent(item.quota);
                        const isAutoMetered =
                          item.quota.source === "provider_api" ||
                          item.quota.source === "cli_probe";
                        const showOverrideControls =
                          !isAutoMetered ||
                          Boolean(expandedQuotaOverrides[item.providerId]);

                        return (
                          <div
                            key={item.providerId}
                            data-testid={`settings-quota-row-${item.providerId}`}
                            className="px-4 py-3 space-y-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-medium text-[var(--gs-text)]">
                                {item.displayName}
                                <span className="ml-1.5 font-mono text-[11px] gs-text-muted">
                                  {item.providerId}
                                </span>
                              </div>
                              <div className="flex items-center gap-2.5">
                                <span className="text-[11px] gs-text-muted tabular-nums">
                                  {item.quota.levelLabel}
                                  {remainingPct !== null
                                    ? ` · 剩 ${remainingPct}%`
                                    : ""}
                                  {" · "}
                                  {getQuotaSourceLabel(item.quota.source)}
                                </span>
                                {isAutoMetered && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedQuotaOverrides((prev) => ({
                                        ...prev,
                                        [item.providerId]: !showOverrideControls,
                                      }))
                                    }
                                    className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
                                  >
                                    {showOverrideControls
                                      ? "收起"
                                      : "自定义上限"}
                                  </button>
                                )}
                              </div>
                            </div>

                            {showOverrideControls && (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  disabled={!canManage}
                                  aria-label={`${item.displayName} 套餐名称`}
                                  placeholder="套餐"
                                  value={draft.planLabel}
                                  onChange={(e) =>
                                    setQuotaDrafts((prev) => ({
                                      ...prev,
                                      [item.providerId]: {
                                        ...draft,
                                        planLabel: e.target.value,
                                      },
                                    }))
                                  }
                                  className="gs-input h-7 w-28 rounded-lg border px-2 text-xs"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  disabled={!canManage}
                                  data-testid={`settings-quota-limit-${item.providerId}`}
                                  aria-label={`${item.displayName} 周期上限`}
                                  placeholder="上限"
                                  value={draft.quotaLimit}
                                  onChange={(e) =>
                                    setQuotaDrafts((prev) => ({
                                      ...prev,
                                      [item.providerId]: {
                                        ...draft,
                                        quotaLimit: e.target.value,
                                      },
                                    }))
                                  }
                                  className="gs-input h-7 w-24 rounded-lg border px-2 text-xs tabular-nums"
                                />
                                <StudioSelect
                                  disabled={!canManage}
                                  ariaLabel={`${item.displayName} 计量单位`}
                                  value={draft.quotaUnit || "usd"}
                                  size="sm"
                                  onChange={(val) =>
                                    setQuotaDrafts((prev) => ({
                                      ...prev,
                                      [item.providerId]: {
                                        ...draft,
                                        quotaUnit: val as
                                          | "usd"
                                          | "tokens"
                                          | "requests"
                                          | "credits"
                                          | "percent",
                                      },
                                    }))
                                  }
                                  options={[
                                    { value: "usd", label: "USD" },
                                    { value: "requests", label: "次" },
                                    { value: "tokens", label: "Tokens" },
                                    { value: "credits", label: "积分" },
                                  ]}
                                  className="w-24"
                                />
                                <StudioSelect
                                  disabled={!canManage}
                                  ariaLabel={`${item.displayName} 重置周期`}
                                  value={draft.resetCycle}
                                  size="sm"
                                  onChange={(val) =>
                                    setQuotaDrafts((prev) => ({
                                      ...prev,
                                      [item.providerId]: {
                                        ...draft,
                                        resetCycle: val as
                                          | "hourly"
                                          | "rolling_5h"
                                          | "daily"
                                          | "weekly"
                                          | "monthly"
                                          | "billing_cycle"
                                          | "unknown",
                                      },
                                    }))
                                  }
                                  options={[
                                    { value: "daily", label: "每日" },
                                    { value: "weekly", label: "每周" },
                                    { value: "monthly", label: "每月" },
                                    { value: "rolling_5h", label: "5 小时" },
                                    { value: "hourly", label: "每小时" },
                                    { value: "billing_cycle", label: "账单周期" },
                                    { value: "unknown", label: "未知" },
                                  ]}
                                  className="w-28"
                                />
                                {canManage && (
                                  <div className="flex items-center gap-1.5 ml-auto">
                                    <button
                                      type="button"
                                      data-testid={`settings-quota-save-${item.providerId}`}
                                      disabled={isSavingThis}
                                      onClick={() =>
                                        void handleSaveProviderQuota(
                                          item.providerId,
                                          false,
                                        )
                                      }
                                      className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                                    >
                                      <StudioIcon name="save" size="xs" />
                                      <span>
                                        {isSavingThis ? "保存中…" : "保存"}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingThis}
                                      onClick={() =>
                                        void handleSaveProviderQuota(
                                          item.providerId,
                                          true,
                                        )
                                      }
                                      className="gs-btn-ghost rounded-lg border px-2 py-1 text-[11px] disabled:opacity-50"
                                    >
                                      清除
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </SettingsSection>

                  <form onSubmit={handleSave} className="space-y-6">
                    <SettingsSection
                      id="settings-budget-section"
                      testId="settings-budget-card"
                      title="预算控制"
                      highlighted={
                        highlightedAnchor === "settings-budget-section"
                      }
                    >
                      <SettingsRow
                        label="每日预算 (USD)"
                        help={UI_HELP_COPY.dailyBudget}
                      >
                        <input
                          type="number"
                          data-testid="settings-daily-budget-input"
                          aria-label="每日预算 USD"
                          step="0.5"
                          min={0}
                          max={10000}
                          disabled={!canManage}
                          value={dailyBudgetUsd}
                          onChange={(e) => {
                            markSettingsDirty();
                            setDailyBudgetUsd(Number(e.target.value) || 0);
                          }}
                          className="gs-input h-8 w-28 rounded-lg border px-2.5 text-right text-xs tabular-nums"
                        />
                      </SettingsRow>
                    </SettingsSection>

                    <SettingsSection
                      id="settings-model-failover-section"
                      testId="settings-model-failover-card"
                      title="限额自动切换"
                      highlighted={
                        highlightedAnchor === "settings-model-failover-section"
                      }
                    >
                      <SettingsRow
                        label="额度上限自动切换"
                        help={UI_HELP_COPY.quotaFailover}
                        helpTestId="settings-help-quota-failover"
                      >
                        <SettingsSwitch
                          testId="settings-failover-enabled"
                          ariaLabel="额度上限自动切换"
                          checked={modelFallbackPolicy.enabled}
                          disabled={!canManage}
                          onChange={(checked) => {
                            markSettingsDirty();
                            setModelFallbackPolicy((prev) => ({
                              ...prev,
                              enabled: checked,
                            }));
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="跨 CLI 同款接力"
                        help={UI_HELP_COPY.crossCliRelay}
                      >
                        <SettingsSwitch
                          testId="settings-failover-cross-cli"
                          ariaLabel="跨 CLI 同款接力"
                          checked={
                            modelFallbackPolicy.autoSameModelCrossProvider
                          }
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            markSettingsDirty();
                            setModelFallbackPolicy((prev) => ({
                              ...prev,
                              autoSameModelCrossProvider: checked,
                            }));
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="严格能力底线"
                        help={UI_HELP_COPY.strictTierFloor}
                      >
                        <SettingsSwitch
                          testId="settings-failover-strict-floor"
                          ariaLabel="严格能力底线"
                          checked={modelFallbackPolicy.strictCapabilityFloor}
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            markSettingsDirty();
                            setModelFallbackPolicy((prev) => ({
                              ...prev,
                              strictCapabilityFloor: checked,
                            }));
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="余量预警阈值"
                        help={UI_HELP_COPY.quotaAlertThreshold}
                      >
                        <StudioSelect
                          ariaLabel="余量预警阈值"
                          testId="settings-failover-safety-buffer"
                          value={String(
                            modelFallbackPolicy.safetyBufferPercent,
                          )}
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          tabularNums
                          onChange={(val) => {
                            markSettingsDirty();
                            setModelFallbackPolicy((prev) => ({
                              ...prev,
                              safetyBufferPercent: Number(val),
                            }));
                          }}
                          options={[
                            { value: "0", label: "0%（耗尽后切换）" },
                            { value: "5", label: "5%（推荐）" },
                            { value: "10", label: "10%" },
                            { value: "15", label: "15%" },
                          ]}
                          className="w-full sm:w-[172px] max-w-full min-w-0"
                        />
                      </SettingsRow>

                      <div className="px-4 py-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
                            <span>全局备选链</span>
                            <StudioHelpTip
                              title={UI_HELP_COPY.globalFallbackChain.title}
                              content={UI_HELP_COPY.globalFallbackChain.body}
                            />
                          </span>
                          {canManage && (
                            <button
                              type="button"
                              data-testid="settings-global-fallback-add"
                              disabled={
                                !modelFallbackPolicy.enabled ||
                                modelFallbackPolicy.globalFallbacks.length >= 8
                              }
                              onClick={() => {
                                markSettingsDirty();
                                setModelFallbackPolicy((prev) => ({
                                  ...prev,
                                  globalFallbacks: [
                                    ...prev.globalFallbacks,
                                    {
                                      providerId:
                                        knownAgentIds[0] ?? "antigravity",
                                      modelId: "",
                                    },
                                  ],
                                }));
                              }}
                              className="gs-btn-ghost rounded-lg px-2.5 py-0.5 text-[11px] font-medium disabled:opacity-40"
                            >
                              + 添加
                            </button>
                          )}
                        </div>

                        {modelFallbackPolicy.globalFallbacks.length > 0 && (
                          <div className="space-y-1.5 pt-0.5">
                            {modelFallbackPolicy.globalFallbacks.map(
                              (fb, idx) => {
                                const fbModels = getModelsForProvider(
                                  fb.providerId,
                                );
                                const fbView = resolveModelAndEffortView(
                                  fb.providerId,
                                  fb.modelId,
                                  fb.effort,
                                );
                                return (
                                  <div
                                    key={`global-fb-${idx}`}
                                    className="gs-model-fallback-row"
                                  >
                                    <span className="text-[10.5px] gs-text-muted w-5 shrink-0 tabular-nums">
                                      #{idx + 1}
                                    </span>
                                    <div className="gs-model-matrix-fields gs-model-matrix-fields-fallback">
                                      <div className="gs-model-field gs-model-field-cli">
                                        <span className="gs-model-field-label">
                                          CLI
                                        </span>
                                        <StudioSelect
                                          testId={`settings-global-fallback-provider-${idx}`}
                                          ariaLabel={`全局备选 ${idx + 1} CLI`}
                                          value={fb.providerId}
                                          disabled={
                                            !canManage ||
                                            !modelFallbackPolicy.enabled
                                          }
                                          size="sm"
                                          onChange={(nextProv) => {
                                            const incompatible =
                                              shouldClearIncompatibleModel(
                                                fbView.displayModelId,
                                                fb.providerId,
                                                nextProv,
                                              );
                                            const nextModel = incompatible
                                              ? ""
                                              : fbView.displayModelId;
                                            const nextEffort = incompatible
                                              ? ""
                                              : reconcileEffortForModel(
                                                  fbView.displayEffort,
                                                  nextProv,
                                                  nextModel,
                                                );
                                            markSettingsDirty();
                                            setModelFallbackPolicy((prev) => {
                                              const next = [
                                                ...prev.globalFallbacks,
                                              ];
                                              const entry = {
                                                ...next[idx]!,
                                                providerId: nextProv,
                                                modelId: nextModel,
                                              };
                                              if (nextEffort) {
                                                entry.effort = nextEffort;
                                              } else {
                                                delete entry.effort;
                                              }
                                              next[idx] = entry;
                                              return {
                                                ...prev,
                                                globalFallbacks: next,
                                              };
                                            });
                                          }}
                                          options={knownAgentIds.map((id) => ({
                                            value: id,
                                            label: providerDisplayLabel(id),
                                          }))}
                                          className="w-full min-w-0"
                                        />
                                      </div>
                                      <div className="gs-model-field gs-model-field-model">
                                        <span className="gs-model-field-label">
                                          模型
                                        </span>
                                        <ModelSelect
                                          testId={`settings-global-fallback-model-${idx}`}
                                          ariaLabel={`全局备选 ${idx + 1} 模型`}
                                          value={fbView.displayModelId}
                                          models={fbModels}
                                          emptyLabel="选择备选模型"
                                          defaultModelHint={
                                            fbView.defaultModelHint
                                          }
                                          disabled={
                                            !canManage ||
                                            !modelFallbackPolicy.enabled
                                          }
                                          size="sm"
                                          onChange={(val) => {
                                            const nextEffort =
                                              reconcileEffortForModel(
                                                fbView.displayEffort,
                                                fb.providerId,
                                                val,
                                              );
                                            markSettingsDirty();
                                            setModelFallbackPolicy((prev) => {
                                              const next = [
                                                ...prev.globalFallbacks,
                                              ];
                                              const entry = {
                                                ...next[idx]!,
                                                modelId: val,
                                              };
                                              if (nextEffort) {
                                                entry.effort = nextEffort;
                                              } else {
                                                delete entry.effort;
                                              }
                                              next[idx] = entry;
                                              return {
                                                ...prev,
                                                globalFallbacks: next,
                                              };
                                            });
                                          }}
                                          className="w-full min-w-0"
                                        />
                                      </div>
                                      <div className="gs-model-field gs-model-field-effort">
                                        <span className="gs-model-field-label">
                                          档位
                                        </span>
                                        <ModelEffortSelect
                                          testId={`settings-global-fallback-effort-${idx}`}
                                          ariaLabel={`全局备选 ${idx + 1} 模型档位`}
                                          value={fbView.displayEffort}
                                          supportedEfforts={
                                            fbView.supportedEfforts
                                          }
                                          defaultEffort={fbView.defaultEffort}
                                          isModelExplicitlyUnsupported={
                                            fbView.isModelExplicitlyUnsupported
                                          }
                                          emptyLabel="默认"
                                          disabled={
                                            !canManage ||
                                            !modelFallbackPolicy.enabled
                                          }
                                          size="sm"
                                          onChange={(nextEffort) => {
                                            markSettingsDirty();
                                            setModelFallbackPolicy((prev) => {
                                              const next = [
                                                ...prev.globalFallbacks,
                                              ];
                                              const entry = {
                                                ...next[idx]!,
                                                modelId: fbView.displayModelId,
                                              };
                                              if (nextEffort) {
                                                entry.effort = nextEffort;
                                              } else {
                                                delete entry.effort;
                                              }
                                              next[idx] = entry;
                                              return {
                                                ...prev,
                                                globalFallbacks: next,
                                              };
                                            });
                                          }}
                                          className="w-full min-w-0"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex items-center justify-end shrink-0">
                                      {canManage && (
                                        <button
                                          type="button"
                                          aria-label="移除全局备选"
                                          onClick={() => {
                                            markSettingsDirty();
                                            setModelFallbackPolicy((prev) => ({
                                              ...prev,
                                              globalFallbacks:
                                                prev.globalFallbacks.filter(
                                                  (_, j) => j !== idx,
                                                ),
                                            }));
                                          }}
                                          className="gs-icon-btn rounded-md p-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                                        >
                                          <StudioIcon name="close" size="xs" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              },
                            )}
                          </div>
                        )}
                      </div>
                    </SettingsSection>

                    {renderServerSettingsSaveBar()}
                  </form>
                </>
              )}

              {section === "plugins" && (
                <>
                  <PluginStoreSection
                    highlighted={highlightedAnchor === "plugin-store"}
                    plugins={studioPlugins}
                    canManage={canManage}
                    onPluginsChange={handlePluginsChange}
                    onRefreshPlugins={refreshStudioPlugins}
                  />

                  <SettingsSection
                    id="settings-markdown-plugins-section"
                    testId="settings-markdown-plugins-card"
                    title="内容渲染插件"
                    help={UI_HELP_COPY.markdownPlugins}
                    highlighted={
                      highlightedAnchor === "settings-markdown-plugins-section"
                    }
                    right={
                      <button
                        type="button"
                        data-testid="settings-markdown-plugins-reset"
                        onClick={() =>
                          defaultMarkdownPluginRegistry.resetEnabledState()
                        }
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                      >
                        <StudioIcon name="retry" size="xs" />
                        <span>恢复默认</span>
                      </button>
                    }
                  >
                    {markdownPlugins.map(({ plugin, enabled }) => (
                      <SettingsRow
                        key={plugin.id}
                        label={plugin.name}
                        hint={plugin.description}
                      >
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={plugin.name}
                          data-testid={`settings-plugin-toggle-${plugin.id}`}
                          onClick={() =>
                            defaultMarkdownPluginRegistry.setEnabled(
                              plugin.id,
                              !enabled,
                            )
                          }
                          className="inline-flex shrink-0 items-center rounded-full py-0.5 transition"
                        >
                          <span
                            className="gs-switch-track"
                            data-checked={enabled ? "true" : "false"}
                            aria-hidden="true"
                          >
                            <span className="gs-switch-thumb" />
                          </span>
                        </button>
                      </SettingsRow>
                    ))}
                  </SettingsSection>
                </>
              )}

              {section === "network" && (
                <>
                  <SettingsSection
                    id="settings-lan-section"
                    testId="lan-discovery-settings-card"
                    title="局域网与设备"
                    help={UI_HELP_COPY.lanDevices}
                    highlighted={highlightedAnchor === "settings-lan-section"}
                    right={
                      <>
                        <span
                          data-testid="lan-discovery-badge"
                          className="gs-badge gs-badge-neutral inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                        >
                          <StudioIcon name="radio" size="xs" tone="muted" />
                          <span>
                            {lanDiscoveryStatus?.udpPort
                              ? `UDP ${lanDiscoveryStatus.udpPort}${lanDiscoveryStatus.mdnsActive ? " · mDNS" : ""}`
                              : "已就绪"}
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label="刷新局域网设备状态"
                          onClick={() => void refreshLanDiscoveryStatus()}
                          className="gs-icon-btn gs-btn-ghost rounded-lg border p-1"
                        >
                          <StudioIcon name="refresh" size="xs" />
                        </button>
                      </>
                    }
                  >
                    <SettingsRow
                      label={
                        <span>
                          连接通道：
                          <span
                            data-testid="settings-active-connection-channel"
                            className="font-semibold"
                          >
                            {connectionChannel === "lan_direct"
                              ? "局域网直连"
                              : connectionChannel === "relay"
                                ? "外网中转"
                                : "本机 / 默认"}
                          </span>
                        </span>
                      }
                    >
                      <button
                        type="button"
                        data-testid="settings-prefer-lan-button"
                        disabled={connectionSwitching}
                        onClick={() => {
                          void switchConnectionChannel("lan").then((res) => {
                            setAppServerUrl(getServerBaseUrl());
                            setClientRelayMeta(getRelayConnectionMeta());
                            setClientHasRelayToken(
                              Boolean(getRelayAccessToken()),
                            );
                            setNotice(
                              res.channel === "lan_direct"
                                ? `已切换为局域网直连（${res.serverUrl}）`
                                : "当前局域网不可达，保持原通道",
                            );
                          });
                        }}
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                      >
                        <StudioIcon name="radio" size="xs" />
                        <span>优先内网</span>
                      </button>
                      {getSavedRelayBackup() && (
                        <button
                          type="button"
                          data-testid="settings-switch-relay-button"
                          disabled={connectionSwitching}
                          onClick={() => {
                            void switchConnectionChannel("relay").then(
                              (res) => {
                                setAppServerUrl(getServerBaseUrl());
                                setClientRelayMeta(getRelayConnectionMeta());
                                setClientHasRelayToken(
                                  Boolean(getRelayAccessToken()),
                                );
                                setNotice(
                                  res.channel === "relay"
                                    ? "已切换至外网中转"
                                    : "未找到外网中转配置",
                                );
                              },
                            );
                          }}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <StudioIcon name="globe" size="xs" />
                          <span>切换中转</span>
                        </button>
                      )}
                    </SettingsRow>

                    {canManage &&
                      lanDiscoveryStatus &&
                      (lanDiscoveryStatus.pendingRequests?.length ?? 0) > 0 &&
                      lanDiscoveryStatus.pendingRequests.map((req) => (
                        <div
                          key={req.id}
                          data-testid={`settings-pending-pairing-${req.id}`}
                          className="gs-callout-warning flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--gs-text)] truncate">
                              {req.deviceName}{" "}
                              <span className="font-mono ml-1">
                                [{req.verificationCode}]
                              </span>
                            </div>
                            <div className="text-[11px] gs-text-muted">
                              {req.devicePlatform.toUpperCase()}
                              {req.deviceModel ? ` · ${req.deviceModel}` : ""}
                              {req.clientIp ? ` · ${req.clientIp}` : ""}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={lanActionBusyId === req.id}
                              onClick={async () => {
                                setLanActionBusyId(req.id);
                                try {
                                  await approveLanPairing(req.id);
                                  setNotice(`已授权「${req.deviceName}」`);
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : "授权失败",
                                  );
                                } finally {
                                  setLanActionBusyId(null);
                                }
                              }}
                              className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              允许
                            </button>
                            <button
                              type="button"
                              disabled={lanActionBusyId === req.id}
                              onClick={async () => {
                                setLanActionBusyId(req.id);
                                try {
                                  await rejectLanPairing(req.id);
                                  setNotice(`已拒绝「${req.deviceName}」`);
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : "拒绝失败",
                                  );
                                } finally {
                                  setLanActionBusyId(null);
                                }
                              }}
                              className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                            >
                              拒绝
                            </button>
                          </div>
                        </div>
                      ))}

                    {canManage &&
                      (!lanDiscoveryStatus ||
                      (lanDiscoveryStatus.pairedDevices?.length ?? 0) === 0 ? (
                        <div className="px-4 py-3 text-[11px] gs-text-muted">
                          暂无已授权移动设备
                        </div>
                      ) : (
                        lanDiscoveryStatus.pairedDevices.map((dev) => (
                          <div
                            key={dev.id}
                            data-testid={`paired-device-row-${dev.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--gs-text)] truncate">
                                {dev.deviceName}
                              </div>
                              <div className="text-[11px] gs-text-muted truncate">
                                {dev.devicePlatform.toUpperCase()}
                                {dev.deviceModel ? ` · ${dev.deviceModel}` : ""}
                                {dev.lastIp ? ` · ${dev.lastIp}` : ""}
                              </div>
                            </div>
                            <button
                              type="button"
                              data-testid={`revoke-paired-device-${dev.id}`}
                              disabled={lanActionBusyId === dev.id}
                              onClick={async () => {
                                setLanActionBusyId(dev.id);
                                try {
                                  await revokePairedDevice(dev.id);
                                  setNotice(`已撤销「${dev.deviceName}」授权`);
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : "撤销失败",
                                  );
                                } finally {
                                  setLanActionBusyId(null);
                                }
                              }}
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[11px] font-medium hover:text-[var(--gs-danger)] disabled:opacity-50"
                            >
                              <StudioIcon name="trash" size="xs" />
                              <span>撤销</span>
                            </button>
                          </div>
                        ))
                      ))}
                  </SettingsSection>

                  <form onSubmit={handleSaveRelayConfig}>
                    <SettingsSection
                      id="settings-relay-section"
                      testId="relay-settings-card"
                      title="外网中转"
                      help={UI_HELP_COPY.externalRelay}
                      highlighted={
                        highlightedAnchor === "settings-relay-section"
                      }
                      right={
                        <>
                          <span
                            data-testid="relay-status-badge"
                            className={`${relayStatusSignal.badgeClass} inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-medium`}
                          >
                            <StatusSignalIndicator
                              signal={relayStatusSignal}
                              showQuietIcon
                            />
                            <span>{relayStatusSignal.label}</span>
                            {relayConfig?.status.latencyMs !== null &&
                              relayConfig?.status.latencyMs !== undefined && (
                                <span className="tabular-nums opacity-75">
                                  · {relayConfig.status.latencyMs}ms
                                </span>
                              )}
                          </span>
                          <button
                            type="button"
                            aria-label="刷新中转状态"
                            onClick={() => void loadRelayConfig()}
                            className="gs-icon-btn gs-btn-ghost rounded-lg border p-1"
                          >
                            <StudioIcon name="refresh" size="xs" />
                          </button>
                        </>
                      }
                    >
                      {relayConfig?.status.lastError && (
                        <div className="gs-callout-warning px-4 py-2 text-[11px]">
                          {relayConfig.status.lastError}
                        </div>
                      )}

                      <SettingsRow label="启用外网中转">
                        <SettingsSwitch
                          testId="relay-enabled-toggle"
                          ariaLabel="启用外网中转"
                          checked={relayEnabled}
                          disabled={!canManage}
                          onChange={(checked) => setRelayEnabled(checked)}
                        />
                      </SettingsRow>

                      <SettingsRow label="中转地址">
                        <input
                          id="relay-url-field"
                          type="url"
                          aria-label="中转服务器地址"
                          data-testid="relay-url-input"
                          disabled={!canManage}
                          value={relayUrlInput}
                          onChange={(e) => setRelayUrlInput(e.target.value)}
                          placeholder="https://relay.your-domain.com"
                          className="gs-input h-8 w-64 max-w-full rounded-lg border px-2.5 text-xs font-mono disabled:opacity-60"
                        />
                      </SettingsRow>

                      <SettingsRow label="节点 ID">
                        <input
                          id="relay-node-id-field"
                          type="text"
                          aria-label="节点 ID"
                          data-testid="relay-node-id-input"
                          disabled={!canManage}
                          value={relayNodeIdInput}
                          onChange={(e) => setRelayNodeIdInput(e.target.value)}
                          placeholder="mac-mini-home"
                          className="gs-input h-8 w-48 max-w-full rounded-lg border px-2.5 text-xs font-mono disabled:opacity-60"
                        />
                      </SettingsRow>

                      <SettingsRow label="节点名称">
                        <input
                          id="relay-node-name-field"
                          type="text"
                          aria-label="节点名称"
                          data-testid="relay-node-name-input"
                          disabled={!canManage}
                          value={relayNodeNameInput}
                          onChange={(e) =>
                            setRelayNodeNameInput(e.target.value)
                          }
                          placeholder="工作室 Mac mini"
                          className="gs-input h-8 w-48 max-w-full rounded-lg border px-2.5 text-xs disabled:opacity-60"
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="共享密钥"
                        help={UI_HELP_COPY.relayToken}
                      >
                        <input
                          id="relay-secret-field"
                          type="password"
                          aria-label="共享密钥"
                          data-testid="relay-secret-input"
                          disabled={!canManage}
                          value={relaySecretInput}
                          onChange={(e) => setRelaySecretInput(e.target.value)}
                          placeholder={
                            relayConfig?.hasRelaySecret
                              ? "已保存（留空不变）"
                              : "至少 8 位"
                          }
                          className="gs-input h-8 w-48 max-w-full rounded-lg border px-2.5 text-xs font-mono disabled:opacity-60"
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="局域网允许 HTTP"
                        help={UI_HELP_COPY.lanHttp}
                      >
                        <SettingsSwitch
                          ariaLabel="允许局域网测试中转使用 HTTP"
                          checked={relayAllowLanInput}
                          disabled={!canManage}
                          onChange={(checked) => setRelayAllowLanInput(checked)}
                        />
                      </SettingsRow>

                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
                          <button
                            type="submit"
                            data-testid="relay-save-button"
                            disabled={savingRelay}
                            className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold disabled:opacity-50"
                          >
                            {savingRelay ? (
                              <StudioIcon name="loader" size="xs" spin />
                            ) : (
                              <StudioIcon name="save" size="xs" />
                            )}
                            <span>保存</span>
                          </button>
                          <button
                            type="button"
                            data-testid="relay-reconnect-button"
                            disabled={
                              reconnectingRelay || !relayConfig?.enabled
                            }
                            onClick={() => void handleReconnectRelay()}
                            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium disabled:opacity-50"
                          >
                            <StudioIcon
                              name="refresh"
                              size="xs"
                              spin={reconnectingRelay}
                            />
                            <span>重连</span>
                          </button>
                          <button
                            type="button"
                            data-testid="relay-generate-pairing-button"
                            disabled={
                              generatingPairing ||
                              relayConfig?.status.state !== "connected"
                            }
                            onClick={() => void handleGeneratePairingCode()}
                            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium disabled:opacity-50"
                          >
                            {generatingPairing ? (
                              <StudioIcon name="loader" size="xs" spin />
                            ) : (
                              <StudioIcon name="key" size="xs" />
                            )}
                            <span>生成配对码</span>
                          </button>
                        </div>
                      )}

                      {relayConfig?.endpointUrl && (
                        <>
                          <SettingsRow label="接入地址">
                            <span
                              title={relayConfig.endpointUrl}
                              className="font-mono text-[11px] gs-text-muted truncate max-w-full sm:max-w-[260px] min-w-0"
                            >
                              {relayConfig.endpointUrl}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(relayConfig.endpointUrl!)
                              }
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
                            >
                              <StudioIcon
                                name={
                                  copiedUrl === relayConfig.endpointUrl
                                    ? "check"
                                    : "copy"
                                }
                                size="xs"
                                tone={
                                  copiedUrl === relayConfig.endpointUrl
                                    ? "primary"
                                    : "muted"
                                }
                              />
                              <span>
                                {copiedUrl === relayConfig.endpointUrl
                                  ? "已复制"
                                  : "复制"}
                              </span>
                            </button>
                          </SettingsRow>

                          {relayConfig.clientAccessToken && (
                            <SettingsRow label="访问密钥">
                              <span
                                title={relayConfig.clientAccessToken}
                                className="font-mono text-[11px] gs-text-muted truncate max-w-full sm:max-w-[200px] min-w-0"
                              >
                                {relayConfig.clientAccessToken}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(relayConfig.clientAccessToken!)
                                }
                                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
                              >
                                <StudioIcon
                                  name={
                                    copiedUrl === relayConfig.clientAccessToken
                                      ? "check"
                                      : "copy"
                                  }
                                  size="xs"
                                  tone={
                                    copiedUrl === relayConfig.clientAccessToken
                                      ? "primary"
                                      : "muted"
                                  }
                                />
                                <span>
                                  {copiedUrl === relayConfig.clientAccessToken
                                    ? "已复制"
                                    : "复制"}
                                </span>
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  disabled={rotatingRelayToken}
                                  onClick={() => void handleRotateRelayToken()}
                                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] disabled:opacity-50"
                                >
                                  <StudioIcon name="retry" size="xs" />
                                  <span>轮换</span>
                                </button>
                              )}
                            </SettingsRow>
                          )}

                          {pairingResult && (
                            <div
                              data-testid="relay-pairing-result"
                              className="gs-callout-success flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                            >
                              <div>
                                <div className="text-[11px] gs-text-muted">
                                  配对码（5 分钟有效）
                                </div>
                                <div
                                  data-testid="relay-pairing-code-value"
                                  className="text-base font-bold tracking-widest font-mono"
                                >
                                  {pairingResult.code}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => copyText(pairingResult.code)}
                                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                                >
                                  <StudioIcon name="copy" size="xs" />
                                  <span>复制码</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(pairingResult.pairingString)
                                  }
                                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                                >
                                  <StudioIcon name="link" size="xs" />
                                  <span>复制串</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </SettingsSection>
                  </form>

                  <SettingsSection
                    id="settings-connect-info-section"
                    testId="app-connect-info-card"
                    title="连接地址"
                    highlighted={
                      highlightedAnchor === "settings-connect-info-section"
                    }
                  >
                    {connectInfo &&
                      [
                        connectInfo.relay?.enabled &&
                        connectInfo.relay.endpointUrl
                          ? connectInfo.relay.endpointUrl
                          : null,
                        connectInfo.recommendedMobileUrl,
                        ...(connectInfo.lanUrls ?? []).filter(
                          (u) => u !== connectInfo.recommendedMobileUrl,
                        ),
                        connectInfo.localUrl,
                      ]
                        .filter((u): u is string => Boolean(u))
                        .map((url) => (
                          <div
                            key={url}
                            className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
                          >
                            <span className="font-mono truncate text-[var(--gs-text-secondary)]">
                              {url}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(url)}
                              className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
                            >
                              <StudioIcon
                                name={copiedUrl === url ? "check" : "copy"}
                                size="xs"
                                tone={copiedUrl === url ? "primary" : "muted"}
                              />
                              <span>{copiedUrl === url ? "已复制" : "复制"}</span>
                            </button>
                          </div>
                        ))}

                    <SettingsRow
                      label="直连地址"
                      hint={
                        clientRelayMeta && clientHasRelayToken
                          ? `当前：中转 (${clientRelayMeta.nodeName || clientRelayMeta.nodeId})`
                          : undefined
                      }
                    >
                      <input
                        type="url"
                        aria-label="自定义局域网直连地址"
                        data-testid="settings-app-server-url"
                        value={appServerUrl}
                        onChange={(e) => setAppServerUrl(e.target.value)}
                        placeholder="http://192.168.1.8:3900"
                        className="gs-input h-8 w-56 max-w-full rounded-lg border px-2.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          clearRelayConnectionConfig();
                          setClientRelayMeta(null);
                          setClientHasRelayToken(false);
                          const saved = setServerBaseUrl(appServerUrl);
                          setAppServerUrl(saved);
                          setNotice(
                            saved
                              ? `已切换直连地址为 ${saved}`
                              : "已恢复默认服务端地址",
                          );
                        }}
                        className="gs-btn-ghost h-8 rounded-lg border px-2.5 text-[11px] font-medium"
                      >
                        应用
                      </button>
                    </SettingsRow>

                    <SettingsRow
                      label="外网配对串"
                      help={UI_HELP_COPY.relayPairingString}
                    >
                      <input
                        type="text"
                        aria-label="粘贴外网中转配对串"
                        data-testid="settings-client-relay-pairing-input"
                        value={clientRelayPairingInput}
                        onChange={(e) =>
                          setClientRelayPairingInput(e.target.value)
                        }
                        placeholder="gsrelay://pair?..."
                        className="gs-input h-8 w-56 max-w-full rounded-lg border px-2.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const parsed = parseRelayPairingString(
                            clientRelayPairingInput,
                          );
                          if (!parsed.ok) {
                            setError(parsed.message);
                            return;
                          }
                          const applied = setRelayConnectionConfig({
                            relayUrl: parsed.bundle.relayUrl,
                            nodeId: parsed.bundle.nodeId,
                            relayToken: parsed.bundle.relayToken,
                            nodeName: parsed.bundle.nodeName,
                            allowInsecureLan: parsed.bundle.allowInsecureLan,
                          });
                          saveRelayBackup({
                            relayUrl: parsed.bundle.relayUrl,
                            nodeId: parsed.bundle.nodeId,
                            relayToken: parsed.bundle.relayToken,
                            nodeName: parsed.bundle.nodeName,
                            allowInsecureLan: Boolean(
                              parsed.bundle.allowInsecureLan,
                            ),
                          });
                          setAppServerUrl(applied.endpointUrl);
                          setClientRelayMeta(getRelayConnectionMeta());
                          setClientHasRelayToken(true);
                          setClientRelayPairingInput("");
                          setError(null);
                          setNotice(
                            `已切换至中转节点 ${parsed.bundle.nodeName || parsed.bundle.nodeId}`,
                          );
                        }}
                        className="gs-btn-ghost h-8 rounded-lg border px-2.5 text-[11px] font-medium"
                      >
                        应用
                      </button>
                    </SettingsRow>
                  </SettingsSection>
                </>
              )}

              {section === "updates" && (
                <UpdateDistributionSettingsCard
                  canManage={canManage}
                  highlighted={highlightedAnchor === "settings-updates-section"}
                  onRestartServer={triggerServerRestart}
                  onSelfRebuildAndRestart={triggerSelfRebuildAndRestart}
                  onReloadClientUi={triggerClientUiReload}
                  onNotice={(msg) => {
                    setError(null);
                    setNotice(msg);
                  }}
                  onError={(msg) => {
                    setNotice(null);
                    setError(msg);
                  }}
                />
              )}

              {section === "account" && (
                <>
                  <SettingsSection
                    id="settings-account-section"
                    testId="settings-account-card"
                    title="当前账户"
                    highlighted={
                      highlightedAnchor === "settings-account-section"
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--gs-surface-hover)] text-sm font-semibold">
                          {displayInitial}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold truncate">
                              {user?.displayName ?? "创作者"}
                            </span>
                            <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                              {roleLabel}
                            </span>
                          </div>
                          <div className="text-[11px] gs-text-muted font-mono mt-0.5">
                            @{user?.username ?? "admin"}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid="settings-open-account-modal-button"
                        onClick={() => setAccountModalOpen(true)}
                        className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                      >
                        <StudioIcon name="key" size="xs" />
                        <span>修改口令</span>
                      </button>
                    </div>

                    {user?.mustChangePassword && (
                      <div className="gs-callout-warning flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                        <div className="flex items-center gap-2 text-[var(--gs-text-secondary)]">
                          <StudioIcon
                            name="shield-alert"
                            size="sm"
                            tone="warning"
                          />
                          <span>当前使用默认口令，建议修改</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAccountModalOpen(true)}
                          className="gs-btn-ghost rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px] font-medium"
                        >
                          立即修改
                        </button>
                      </div>
                    )}
                  </SettingsSection>

                  <SettingsSection
                    id="settings-session-section"
                    testId="settings-session-card"
                    title="会话操作"
                    highlighted={
                      highlightedAnchor === "settings-session-section"
                    }
                  >
                    <SettingsRow
                      label="同步工作区数据"
                      hint="重新拉取项目列表、任务状态与订阅额度数据"
                    >
                      <button
                        type="button"
                        onClick={() => void refreshAll()}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition"
                      >
                        <StudioIcon
                          name="refresh"
                          size="xs"
                          spin={loadingData}
                        />
                        <span>刷新数据</span>
                      </button>
                    </SettingsRow>

                    <SettingsRow
                      label="退出当前登录"
                      hint="清除本地会话状态并返回登录界面"
                    >
                      <button
                        type="button"
                        onClick={() => void logout()}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium hover:text-[var(--gs-danger)] transition"
                      >
                        <StudioIcon name="logout" size="xs" />
                        <span>退出登录</span>
                      </button>
                    </SettingsRow>
                  </SettingsSection>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
