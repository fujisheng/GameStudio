import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { AvatarPicker } from "./AvatarPicker";
import { UserAvatar } from "./UserAvatar";
import { PluginStoreSection } from "./PluginStoreSection";
import { UpdateDistributionSettingsCard } from "./UpdateDistributionSettingsCard";
const OrgExternalChannelsPanel = lazy(() =>
  import("./team/OrgExternalChannelsPanel").then((m) => ({
    default: m.OrgExternalChannelsPanel,
  })),
);
const OrgAutomationsPanel = lazy(() =>
  import("./team/OrgAutomationsPanel").then((m) => ({
    default: m.OrgAutomationsPanel,
  })),
);
const OrgCostAndGuardrailsPanel = lazy(() =>
  import("./team/OrgCostAndGuardrailsPanel").then((m) => ({
    default: m.OrgCostAndGuardrailsPanel,
  })),
);
const MemberTemplatesView = lazy(() =>
  import("./team/MemberTemplatesView").then((m) => ({
    default: m.MemberTemplatesView,
  })),
);
const StudioMembersPanel = lazy(() =>
  import("./team/StudioMembersPanel").then((m) => ({
    default: m.StudioMembersPanel,
  })),
);
import { SystemThemeSync } from "./v3/settings/SystemThemeSync";
import { Skeleton } from "./ui/Skeleton";
import {
  STARTUP_PREFERENCE_OPTIONS,
  isStartupPreference,
} from "../lib/v3/settings-startup";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import {
  readStartupPreference,
  writeStartupPreference,
  type StartupPreference,
} from "../lib/v3/workspace-state";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { resolveConnectionRuntimeSignal } from "../lib/status-signals";
import {
  OUTPUT_LANGUAGE_META,
  getOutputLanguageMeta,
  migrateV1ToV2DispatchConfig,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelFallbackPolicy,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  encodeRelayPairingString,
  parseRelayPairingString,
  validateRelayUrl,
  type DispatchActivityId,
  type DispatchPreset,
  type ModelCatalogOverride,
  type ModelFallbackPolicy,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OutputLanguage,
  type PreMergeReviewMode,
  type QuotaPoolCooldown,
  type TasteProfile,
  type TasteProfileCategory,
} from "@gamestudio/protocol";
import {
  api,
  type ClientConnectInfo,
  type DiscoveredProviderInfo,
  type EffectiveModelCatalogResponse,
  type RelayPairingCodeResponse,
  type RelayPublicConfig,
  type TrustLevel,
} from "../lib/api";
import { ThemePickerSection } from "./settings/ThemePickerSection";
import { FontPickerSelect } from "./settings/FontPickerSelect";
import {
  loadRuntimeSystemFonts,
  type CatalogFontEntry,
} from "../lib/font-catalog";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveState,
} from "../lib/settings-autosave";
import {
  CHAT_FONT_SIZE_OPTIONS,
  CHAT_LINE_HEIGHT_OPTIONS,
  CODE_FONT_SIZE_OPTIONS,
  CODE_LINE_HEIGHT_OPTIONS,
  DEFAULT_CHAT_FONT_FAMILY,
  DEFAULT_CODE_FONT_FAMILY,
  DEFAULT_STUDIO_TYPOGRAPHY,
  DEFAULT_UI_FONT_FAMILY,
  UI_FONT_SIZE_OPTIONS,
  applyStudioTypographyAttributes,
  isDefaultStudioTypography,
  normalizeStudioTypography,
  type ChatLineHeightId,
  type CodeLineHeightId,
  type StudioTypographySettings,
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
  isCapacitorRuntime,
  setRelayConnectionConfig,
  setServerBaseUrl,
} from "../lib/runtime";
import { getSavedRelayBackup, saveRelayBackup } from "../lib/lan-discovery";
import { PairingQrCodeCard } from "./v3/pairing/PairingQrCodeCard";
import {
  SERVER_CONFIG_SETTINGS_SECTIONS,
  SETTINGS_GROUPS,
  SETTINGS_GROUP_BY_ID,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
  resolveSettingsSectionForAnchor,
  searchSettingsCatalog,
} from "../lib/settings-catalog";
import {
  useStudio,
  type SendShortcutMode,
} from "../lib/store";
import { createDefaultBuiltinPluginRecords } from "../lib/plugins";
import {
  NumberOptionSelect,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "./settings/SettingsControls";
import { ModelCatalogPanel } from "./settings/ModelCatalogPanel";
import { CapabilityLaddersPanel } from "./settings/CapabilityLaddersPanel";
import { ActivityRoutingPanel } from "./settings/ActivityRoutingPanel";
import {
  DISPATCH_PRESET_OPTIONS,
  applyPresetToActivityRouting,
  buildFallbackCatalogFromProviders,
} from "../lib/capability-dispatch-ui";
import { StudioSelect } from "./ui/StudioSelect";

const DispatchSimulatorDialog = lazy(
  () => import("./settings/DispatchSimulatorDialog"),
);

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

export interface StudioSettingsViewProps {
  onBackToSettingsHome?: () => void;
}

export function StudioSettingsView({
  onBackToSettingsHome,
}: StudioSettingsViewProps = {}) {
  const {
    user,
    setUser,
    setActiveTab,
    toggleTheme,
    studioThemeId,
    setStudioTheme,
    resetStudioTheme,
    typography: studioTypography,
    setTypography: studioSetTypography,
    resetTypography: studioResetTypography,
    proMode,
    setProMode,
    notificationsEnabled,
    setNotificationsEnabled,
    sendShortcut,
    setSendShortcut,
    runtimeStatus,
    studioSettings,
    orgFeatureFlags,
    refreshOrgFeatureFlags,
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
    reopenOnboarding,
    logout,
    connectionChannel,
    connectionSwitching,
    switchConnectionChannel,
    lanDiscoveryStatus,
    refreshLanDiscoveryStatus,
    approveLanPairing,
    rejectLanPairing,
    revokePairedDevice,
    projects,
    selectedProjectId,
    canGoBackNavigation,
    goBackNavigation,
  } = useStudio();

  const section = normalizeSettingsSection(settingsSection);
  const setSection = setSettingsSection;
  const workspaceV3 = useOptionalWorkspaceV3();
  const [localStartupPref, setLocalStartupPref] = useState<StartupPreference>(() =>
    readStartupPreference(),
  );
  const startupPref = workspaceV3?.startupPref ?? localStartupPref;
  const setStartupPref = useCallback(
    (pref: StartupPreference) => {
      if (workspaceV3?.setStartupPref) {
        workspaceV3.setStartupPref(pref);
      } else {
        writeStartupPreference(pref);
      }
      setLocalStartupPref(pref);
    },
    [workspaceV3],
  );
  const automationProjects = useMemo(
    () => (projects ?? []).filter((p) => p.status !== "archived"),
    [projects],
  );
  const [automationProjectId, setAutomationProjectId] = useState<string>(() =>
    selectedProjectId && selectedProjectId !== "all" ? selectedProjectId : "",
  );
  const effectiveAutomationProjectId =
    automationProjects.find((p) => p.id === automationProjectId)?.id ??
    automationProjects[0]?.id ??
    "";
  const [automationProjectMembers, setAutomationProjectMembers] = useState<
    Awaited<ReturnType<typeof api.listProjectOrgMembers>>["members"]
  >([]);

  useEffect(() => {
    if (section !== "dispatch" || !effectiveAutomationProjectId) {
      setAutomationProjectMembers([]);
      return;
    }
    if (typeof api.listProjectOrgMembers !== "function") {
      setAutomationProjectMembers([]);
      return;
    }
    let cancelled = false;
    void api
      .listProjectOrgMembers(effectiveAutomationProjectId)
      .then((res) => {
        if (!cancelled) {
          setAutomationProjectMembers(Array.isArray(res?.members) ? res.members : []);
        }
      })
      .catch(() => {
        if (!cancelled) setAutomationProjectMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [section, effectiveAutomationProjectId]);

  // v3 IA：旧深链锚点（如 members / network 下的旧锚点）仅在锚点变化时切换一次分类，避免覆盖用户后续导航
  const lastRedirectedAnchorRef = useRef<string | null>(null);
  useEffect(() => {
    if (!settingsAnchorId) {
      lastRedirectedAnchorRef.current = null;
      return;
    }
    if (lastRedirectedAnchorRef.current === settingsAnchorId) return;
    lastRedirectedAnchorRef.current = settingsAnchorId;
    const anchorSection = resolveSettingsSectionForAnchor(settingsAnchorId);
    if (anchorSection && anchorSection !== section) {
      setSection(anchorSection);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsAnchorId, setSection]);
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

  const [systemFonts, setSystemFonts] = useState<CatalogFontEntry[]>([]);
  const [loadingSystemFonts, setLoadingSystemFonts] = useState(false);

  useEffect(() => {
    if (section !== "appearance") return;
    let active = true;
    setLoadingSystemFonts(true);
    void loadRuntimeSystemFonts()
      .then((list) => {
        if (active) setSystemFonts(list);
      })
      .finally(() => {
        if (active) setLoadingSystemFonts(false);
      });
    return () => {
      active = false;
    };
  }, [section]);

  const [searchQuery, setSearchQuery] = useState("");
  const searchMatches = useMemo(
    () => searchSettingsCatalog(searchQuery),
    [searchQuery],
  );

  const [localAnchorId, setLocalAnchorId] = useState<string | null>(null);
  const [highlightedAnchor, setHighlightedAnchor] = useState<string | null>(
    null,
  );
  const [membersAdvancedOpen, setMembersAdvancedOpen] = useState(false);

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
  const [dispatchSchemaVersion, setDispatchSchemaVersion] = useState<1 | 2>(
    studioSettings?.dispatchSchemaVersion === 2 ? 2 : 1,
  );
  const [dispatchPreset, setDispatchPreset] = useState<DispatchPreset>(
    studioSettings?.dispatchPreset ?? "balanced",
  );
  const [capabilityPools, setCapabilityPools] = useState<NormalizedCapabilityPoolsConfig>(() =>
    studioSettings?.capabilityPools
      ? normalizeCapabilityPoolsConfig(studioSettings.capabilityPools)
      : normalizeCapabilityPoolsConfig({}),
  );
  const [activityRouting, setActivityRouting] = useState<NormalizedActivityRoutingConfig>(() =>
    studioSettings?.activityRouting
      ? normalizeActivityRoutingConfig(
          studioSettings.activityRouting,
          studioSettings.dispatchPreset ?? "balanced",
        )
      : normalizeActivityRoutingConfig({}, studioSettings?.dispatchPreset ?? "balanced"),
  );
  const [modelCatalog, setModelCatalog] = useState<EffectiveModelCatalogResponse | null>(null);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simulatorActivity, setSimulatorActivity] = useState<DispatchActivityId>("code_build");
  const [cooldownsOverride, setCooldownsOverride] = useState<QuotaPoolCooldown[] | null>(null);
  const [clearingCooldownPool, setClearingCooldownPool] = useState<string | null>(null);
  const [modelFallbackPolicy, setModelFallbackPolicy] =
    useState<ModelFallbackPolicy>(() =>
      normalizeModelFallbackPolicy(studioSettings?.modelFallbackPolicy),
    );
  const [studioTasteProfile, setStudioTasteProfile] = useState<TasteProfile | null>(
    null,
  );
  const [newTasteRule, setNewTasteRule] = useState("");
  const [newTasteCategory, setNewTasteCategory] =
    useState<TasteProfileCategory>("aesthetic");
  const [savingTasteItem, setSavingTasteItem] = useState(false);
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
    | { kind: "catalog"; body: { overrides: Record<string, ModelCatalogOverride | null> } }
    | null
  >(null);
  const lastHydratedSettingsJsonRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const canManageRef = useRef(false);

  const deriveV2FromSettings = useCallback(
    (
      source: NonNullable<typeof studioSettings>,
      availProviders?: ReadonlyArray<DiscoveredProviderInfo>,
    ) => {
      const preset: DispatchPreset = source.dispatchPreset ?? "balanced";
      if (
        source.dispatchSchemaVersion === 2 ||
        source.capabilityPools ||
        source.activityRouting
      ) {
        return {
          dispatchSchemaVersion: (source.dispatchSchemaVersion === 2 ? 2 : 1) as 1 | 2,
          dispatchPreset: preset,
          capabilityPools: normalizeCapabilityPoolsConfig(source.capabilityPools ?? {}),
          activityRouting: normalizeActivityRoutingConfig(
            source.activityRouting ?? {},
            preset,
          ),
        };
      }
      const migrated = migrateV1ToV2DispatchConfig(
        {
          dispatcherAgent: source.dispatcherAgent,
          dispatcherModel: source.dispatcherModel,
          dispatcherEffort: source.dispatcherEffort,
          workerAgent: source.workerAgent,
          workerModel: source.workerModel,
          workerEffort: source.workerEffort,
          tierT1Model: source.tierT1Model,
          tierT2Model: source.tierT2Model,
          tierT3Model: source.tierT3Model,
          taskRouting: normalizeTaskTypeRoutingConfig(source.taskRouting),
          modelFallbackPolicy: normalizeModelFallbackPolicy(source.modelFallbackPolicy),
          availableProviders: availProviders,
        },
        preset,
      );
      return {
        dispatchSchemaVersion: 1 as 1 | 2,
        dispatchPreset: preset,
        capabilityPools: migrated.capabilityPools,
        activityRouting: migrated.activityRouting,
      };
    },
    [],
  );

  const serverDraftRef = useRef({
    outputLanguage: normalizeOutputLanguage(studioSettings?.outputLanguage),
    trustLevel: (studioSettings?.trustLevel ?? "key_decisions") as TrustLevel,
    maxAutoHealRounds: studioSettings?.maxAutoHealRounds ?? 2,
    maxConcurrentWorkers: studioSettings?.maxConcurrentWorkers ?? 3,
    mergeAutoL0: studioSettings?.mergeAutoL0 ?? true,
    mergeStrategy: (studioSettings?.mergeStrategy ?? "no_ff") as
      | "no_ff"
      | "squash",
    fastPathEnabled: studioSettings?.fastPathEnabled ?? true,
    dailyBudgetUsd: studioSettings?.dailyBudgetUsd ?? 0,
    workerStallTimeoutSec: studioSettings?.workerStallTimeoutSec ?? 900,
    evolutionMode: (studioSettings?.evolutionMode ?? "approval_required") as
      | "off"
      | "approval_required"
      | "auto_project",
    modelFallbackPolicy: normalizeModelFallbackPolicy(
      studioSettings?.modelFallbackPolicy,
    ),
    dispatchSchemaVersion: (studioSettings?.dispatchSchemaVersion === 2 ? 2 : 1) as 1 | 2,
    dispatchPreset: (studioSettings?.dispatchPreset ?? "balanced") as DispatchPreset,
    capabilityPools: normalizeCapabilityPoolsConfig(studioSettings?.capabilityPools ?? {}),
    activityRouting: normalizeActivityRoutingConfig(
      studioSettings?.activityRouting ?? {},
      studioSettings?.dispatchPreset ?? "balanced",
    ),
  });

  const hydrateFromStudioSettings = useCallback(
    (
      source: NonNullable<typeof studioSettings>,
      availProviders?: ReadonlyArray<DiscoveredProviderInfo>,
    ) => {
      const v2 = deriveV2FromSettings(source, availProviders);
      const normalized = {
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
        modelFallbackPolicy: normalizeModelFallbackPolicy(
          source.modelFallbackPolicy,
        ),
        dispatchSchemaVersion: v2.dispatchSchemaVersion,
        dispatchPreset: v2.dispatchPreset,
        capabilityPools: v2.capabilityPools,
        activityRouting: v2.activityRouting,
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
      setDispatchPreset(normalized.dispatchPreset);
      setCapabilityPools(normalized.capabilityPools);
      setActivityRouting(normalized.activityRouting);
      lastHydratedSettingsJsonRef.current = JSON.stringify(source);
    },
    [deriveV2FromSettings],
  );

  const [providers, setProviders] = useState<DiscoveredProviderInfo[]>(
    () => runtimeStatus?.providers ?? [],
  );
  const [refreshingProviders, setRefreshingProviders] = useState(false);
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
  const [relayAutoSave, setRelayAutoSave] = useState<AutoSaveState>({
    status: "idle",
    error: null,
  });
  const [relayValidationHint, setRelayValidationHint] = useState<string | null>(
    null,
  );
  const relayDraftRef = useRef({
    enabled: false,
    relayUrl: "",
    nodeId: "",
    nodeName: "",
    relaySecret: "",
    allowInsecureLan: false,
  });
  const relayConfigRef = useRef<RelayPublicConfig | null>(null);
  const relaySaveTimerRef = useRef<number | null>(null);
  const relaySavedClearTimerRef = useRef<number | null>(null);
  const relaySeqRef = useRef(0);
  const relayPendingRef = useRef(false);
  const relayFailedPayloadRef = useRef<{
    enabled: boolean;
    relayUrl: string;
    nodeId?: string;
    nodeName: string;
    relaySecret?: string;
    allowInsecureLan: boolean;
  } | null>(null);
  const [rotatingRelayToken, setRotatingRelayToken] = useState(false);
  const [reconnectingRelay, setReconnectingRelay] = useState(false);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [pairingResult, setPairingResult] =
    useState<RelayPairingCodeResponse | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lanActionBusyId, setLanActionBusyId] = useState<string | null>(null);
  type QuotaDraft = {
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
  };
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, QuotaDraft>>({});
  const quotaDraftsRef = useRef<Record<string, QuotaDraft>>({});
  const quotaTimersRef = useRef<Record<string, number>>({});
  const quotaSavedTimersRef = useRef<Record<string, number>>({});
  const quotaSeqRef = useRef<Record<string, number>>({});
  const quotaPendingRef = useRef<Record<string, boolean>>({});
  const quotaFailedRef = useRef<Record<string, boolean>>({});
  const [quotaSaveStates, setQuotaSaveStates] = useState<
    Record<string, AutoSaveState>
  >({});
  const [quotaValidationErrors, setQuotaValidationErrors] = useState<
    Record<string, string | null>
  >({});
  const [clearingQuotaProviderId, setClearingQuotaProviderId] = useState<
    string | null
  >(null);
  const [expandedQuotaOverrides, setExpandedQuotaOverrides] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (!subscriptionUsage) return;
    setQuotaDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of subscriptionUsage.items) {
        if (item.kind !== "provider") continue;
        if (!next[item.providerId]) {
          const initial: QuotaDraft = {
            planLabel: item.planLabel ?? "",
            quotaUnit: item.quota.unit ?? "usd",
            quotaLimit:
              item.quota.limit !== null && item.quota.limit > 0
                ? String(item.quota.limit)
                : "",
            resetCycle: item.quota.resetCycle,
          };
          next[item.providerId] = initial;
          quotaDraftsRef.current[item.providerId] = initial;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [subscriptionUsage]);

  const buildQuotaPayload = (draft: QuotaDraft) => {
    const trimmed = draft.quotaLimit.trim();
    const numericLimit = trimmed !== "" ? Number(trimmed) : null;
    if (
      numericLimit !== null &&
      (!Number.isFinite(numericLimit) || numericLimit < 0)
    ) {
      return { ok: false as const, error: "额度上限必须为非负数字" };
    }
    return {
      ok: true as const,
      payload: {
        planLabel: draft.planLabel.trim() || null,
        quotaUnit:
          numericLimit && numericLimit > 0 && draft.quotaUnit
            ? draft.quotaUnit
            : null,
        quotaLimit: numericLimit && numericLimit > 0 ? numericLimit : null,
        resetCycle: draft.resetCycle ?? "unknown",
      },
    };
  };

  const commitProviderQuota = useCallback(
    async (providerId: string, draft: QuotaDraft, clear = false) => {
      if (!canManageRef.current) return;
      if (clear) {
        if (quotaTimersRef.current[providerId] !== undefined) {
          window.clearTimeout(quotaTimersRef.current[providerId]);
          delete quotaTimersRef.current[providerId];
        }
        quotaPendingRef.current[providerId] = false;
        setClearingQuotaProviderId(providerId);
      } else {
        const built = buildQuotaPayload(draft);
        if (!built.ok) {
          setQuotaValidationErrors((prev) => ({
            ...prev,
            [providerId]: built.error,
          }));
          setQuotaSaveStates((prev) => ({
            ...prev,
            [providerId]: { status: "error", error: built.error },
          }));
          return;
        }
        setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: null }));
      }

      const seq = (quotaSeqRef.current[providerId] ?? 0) + 1;
      quotaSeqRef.current[providerId] = seq;
      quotaPendingRef.current[providerId] = false;
      if (quotaSavedTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaSavedTimersRef.current[providerId]);
        delete quotaSavedTimersRef.current[providerId];
      }
      if (mountedRef.current) {
        setQuotaSaveStates((prev) => ({
          ...prev,
          [providerId]: { status: "saving", error: null },
        }));
      }
      try {
        const body = clear
          ? {
              planLabel: null,
              quotaUnit: null,
              quotaLimit: null,
              resetCycle: "unknown" as const,
            }
          : (buildQuotaPayload(draft) as {
              ok: true;
              payload: {
                planLabel: string | null;
                quotaUnit: "usd" | "tokens" | "requests" | "credits" | "percent" | null;
                quotaLimit: number | null;
                resetCycle: QuotaDraft["resetCycle"];
              };
            }).payload;
        const res = await api.updateSubscriptionQuotaConfig(providerId, body);
        setSubscriptionUsageSnapshot(res.usage);
        if (clear) {
          const resetDraft: QuotaDraft = {
            planLabel: "",
            quotaUnit: "usd",
            quotaLimit: "",
            resetCycle: "unknown",
          };
          quotaDraftsRef.current[providerId] = resetDraft;
          if (mountedRef.current) {
            setQuotaDrafts((prev) => ({ ...prev, [providerId]: resetDraft }));
            setQuotaValidationErrors((prev) => ({
              ...prev,
              [providerId]: null,
            }));
          }
        }
        if (quotaSeqRef.current[providerId] === seq) {
          delete quotaFailedRef.current[providerId];
          if (mountedRef.current) {
            setQuotaSaveStates((prev) => ({
              ...prev,
              [providerId]: { status: "saved", error: null },
            }));
            quotaSavedTimersRef.current[providerId] = window.setTimeout(() => {
              if (mountedRef.current && quotaSeqRef.current[providerId] === seq) {
                setQuotaSaveStates((prev) => ({
                  ...prev,
                  [providerId]: { status: "idle", error: null },
                }));
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
        }
      } catch (err) {
        if (quotaSeqRef.current[providerId] === seq) {
          quotaFailedRef.current[providerId] = true;
          const msg =
            err instanceof Error ? err.message : "保存订阅额度配置失败";
          if (mountedRef.current) {
            setQuotaSaveStates((prev) => ({
              ...prev,
              [providerId]: { status: "error", error: msg },
            }));
          }
        }
      } finally {
        if (clear && mountedRef.current) {
          setClearingQuotaProviderId(null);
        }
      }
    },
    [setSubscriptionUsageSnapshot],
  );

  const updateQuotaDraft = useCallback(
    (
      providerId: string,
      fallbackDraft: QuotaDraft,
      patch: Partial<QuotaDraft>,
      mode: "immediate" | "debounced",
    ) => {
      const current = quotaDraftsRef.current[providerId] ?? fallbackDraft;
      const nextDraft: QuotaDraft = { ...current, ...patch };
      quotaDraftsRef.current[providerId] = nextDraft;
      setQuotaDrafts((prev) => ({ ...prev, [providerId]: nextDraft }));

      if (quotaTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaTimersRef.current[providerId]);
        delete quotaTimersRef.current[providerId];
      }

      if (mode === "immediate") {
        void commitProviderQuota(providerId, nextDraft, false);
      } else {
        const check = buildQuotaPayload(nextDraft);
        if (!check.ok) {
          quotaPendingRef.current[providerId] = false;
          setQuotaValidationErrors((prev) => ({
            ...prev,
            [providerId]: check.error,
          }));
          setQuotaSaveStates((prev) => ({
            ...prev,
            [providerId]: { status: "error", error: check.error },
          }));
          return;
        }
        setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: null }));
        quotaPendingRef.current[providerId] = true;
        quotaTimersRef.current[providerId] = window.setTimeout(() => {
          delete quotaTimersRef.current[providerId];
          void commitProviderQuota(
            providerId,
            quotaDraftsRef.current[providerId] ?? nextDraft,
            false,
          );
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [commitProviderQuota],
  );

  const flushProviderQuota = useCallback(
    (providerId: string) => {
      if (quotaTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaTimersRef.current[providerId]);
        delete quotaTimersRef.current[providerId];
      }
      if (quotaPendingRef.current[providerId] && quotaDraftsRef.current[providerId]) {
        void commitProviderQuota(
          providerId,
          quotaDraftsRef.current[providerId]!,
          false,
        );
      }
    },
    [commitProviderQuota],
  );

  const applyRelayConfigToForm = (
    cfg: RelayPublicConfig,
    options?: { preserveSecretInput?: boolean },
  ) => {
    relayConfigRef.current = cfg;
    setRelayConfig(cfg);
    relayDraftRef.current = {
      enabled: cfg.enabled,
      relayUrl: cfg.relayUrl,
      nodeId: cfg.nodeId,
      nodeName: cfg.nodeName,
      relaySecret: options?.preserveSecretInput
        ? relayDraftRef.current.relaySecret
        : "",
      allowInsecureLan: cfg.allowInsecureLan,
    };
    setRelayEnabled(cfg.enabled);
    setRelayUrlInput(cfg.relayUrl);
    setRelayNodeIdInput(cfg.nodeId);
    setRelayNodeNameInput(cfg.nodeName);
    if (!options?.preserveSecretInput) {
      setRelaySecretInput("");
    }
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
        if (
          res?.settings &&
          serverSaveInFlightRef.current === 0 &&
          !serverSavePendingRef.current &&
          !lastFailedServerActionRef.current
        ) {
          setStudioSettingsSnapshot(res.settings);
        }
      })
      .catch(() => undefined);
    if (typeof api.getModelCatalog === "function") {
      void api
        .getModelCatalog()
        .then((res) => {
          if (res && Array.isArray(res.providers)) {
            setModelCatalog(res);
            if (
              serverSaveInFlightRef.current === 0 &&
              !serverSavePendingRef.current &&
              !lastFailedServerActionRef.current
            ) {
              setDispatchSchemaVersion(res.dispatchSchemaVersion);
              setDispatchPreset(res.dispatchPreset);
              setCapabilityPools(normalizeCapabilityPoolsConfig(res.capabilityPools));
              setActivityRouting(
                normalizeActivityRoutingConfig(res.activityRouting, res.dispatchPreset),
              );
              serverDraftRef.current = {
                ...serverDraftRef.current,
                dispatchSchemaVersion: res.dispatchSchemaVersion,
                dispatchPreset: res.dispatchPreset,
                capabilityPools: normalizeCapabilityPoolsConfig(res.capabilityPools),
                activityRouting: normalizeActivityRoutingConfig(
                  res.activityRouting,
                  res.dispatchPreset,
                ),
              };
            }
          }
        })
        .catch(() => undefined);
    }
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
      serverSaveInFlightRef.current > 0 ||
      serverSavePendingRef.current ||
      lastFailedServerActionRef.current ||
      lastHydratedSettingsJsonRef.current === serialized
    ) {
      return;
    }
    hydrateFromStudioSettings(studioSettings, providers);
  }, [studioSettings, providers, hydrateFromStudioSettings]);

  useEffect(() => {
    if (section !== "quotas") return;
    if (typeof api.getQuotaCooldowns !== "function") return;
    void api
      .getQuotaCooldowns()
      .then((res) => {
        if (res && Array.isArray(res.cooldowns)) {
          setCooldownsOverride(res.cooldowns);
        }
      })
      .catch(() => undefined);
  }, [section]);

  const effectiveCatalog = useMemo<EffectiveModelCatalogResponse>(() => {
    const fallback = buildFallbackCatalogFromProviders(providers, studioSettings);
    if (modelCatalog) {
      return {
        ...modelCatalog,
        dispatchSchemaVersion,
        dispatchPreset,
        capabilityPools,
        activityRouting,
      };
    }
    return {
      ...fallback,
      dispatchSchemaVersion,
      dispatchPreset,
      capabilityPools,
      activityRouting,
    };
  }, [
    modelCatalog,
    providers,
    studioSettings,
    dispatchSchemaVersion,
    dispatchPreset,
    capabilityPools,
    activityRouting,
  ]);

  const effectiveCooldowns = cooldownsOverride ?? subscriptionUsage?.quotaCooldowns ?? [];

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
            const v2 = deriveV2FromSettings(res.settings, providers);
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
              dispatchSchemaVersion: v2.dispatchSchemaVersion,
              dispatchPreset: v2.dispatchPreset,
              capabilityPools: v2.capabilityPools,
              activityRouting: v2.activityRouting,
            };
          }
          if (mountedRef.current) {
            setError(null);
            setServerAutoSave({ status: "saved", error: null });
            if ((res?.pendingCoordinatorSwitches?.length ?? 0) > 0) {
              setNotice(
                "设置已保存；当前正在进行的总控轮次将继续使用原模型完成，新模型将从下一轮自动生效。",
              );
            } else if (options?.customNotice) {
              setNotice(options.customNotice);
            }
            serverSavedClearTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === serverSaveSeqRef.current) {
                setServerAutoSave({ status: "idle", error: null });
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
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
    [deriveV2FromSettings, providers, refreshRuntimeAndDispatch, setStudioSettingsSnapshot],
  );

  const commitModelCatalogPatch = useCallback(
    async (overrides: Record<string, ModelCatalogOverride | null>) => {
      if (!canManageRef.current || typeof api.patchModelCatalog !== "function") return;
      const seq = ++serverSaveSeqRef.current;
      serverSaveInFlightRef.current += 1;
      if (serverSavedClearTimerRef.current !== null) {
        window.clearTimeout(serverSavedClearTimerRef.current);
        serverSavedClearTimerRef.current = null;
      }
      if (mountedRef.current) {
        setServerAutoSave({ status: "saving", error: null });
      }
      try {
        const res = await api.patchModelCatalog({ overrides });
        if (seq === serverSaveSeqRef.current) {
          lastFailedServerActionRef.current = null;
          setModelCatalog(res);
          if (mountedRef.current) {
            setError(null);
            setServerAutoSave({ status: "saved", error: null });
            serverSavedClearTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === serverSaveSeqRef.current) {
                setServerAutoSave({ status: "idle", error: null });
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
        }
        void refreshRuntimeAndDispatch();
      } catch (err) {
        if (seq === serverSaveSeqRef.current) {
          lastFailedServerActionRef.current = {
            kind: "catalog",
            body: { overrides },
          };
          const msg = err instanceof Error ? err.message : "保存模型能力覆写失败";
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
    [refreshRuntimeAndDispatch],
  );

  const commitServerDraftPatch = useCallback(
    (
      patch: Partial<typeof serverDraftRef.current>,
      mode: "immediate" | "debounced" = "immediate",
    ) => {
      if (!canManageRef.current) return;
      const nextDraft = {
        ...serverDraftRef.current,
        ...patch,
      };
      serverDraftRef.current = nextDraft;

      // Never send modelCatalogOverrides or legacy v1 routing fields via PATCH /api/studio/settings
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

  const handleQuickSaveOutputLanguage = async (nextLanguage: OutputLanguage) => {
    if (!can("governance_manage") || nextLanguage === outputLanguage) {
      return;
    }
    setSavingOutputLanguage(true);
    setError(null);
    setNotice(null);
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
  };

  const handleRefreshProviders = async () => {
    setRefreshingProviders(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.getRuntimeProviders(true);
      setProviders(res.providers);
      if (typeof api.getModelCatalog === "function") {
        try {
          const cat = await api.getModelCatalog(true);
          if (cat && Array.isArray(cat.providers)) {
            setModelCatalog(cat);
          }
        } catch {
          // ignore catalog refresh failure when providers endpoint already succeeded
        }
      }
      await refreshRuntimeAndDispatch();
      const onlineCount = res.providers.filter((p) => p.available).length;
      setNotice(`已重新扫描自研 ACP 订阅 CLI，共发现 ${onlineCount} 个可用执行器。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "刷新 ACP 运行时探测失败");
    } finally {
      setRefreshingProviders(false);
    }
  };

  const buildValidRelayPayload = useCallback(
    (draft: typeof relayDraftRef.current) => {
      const trimmedUrl = draft.relayUrl.trim();
      const trimmedSecret = draft.relaySecret.trim();
      const hasExistingSecret = Boolean(relayConfigRef.current?.hasRelaySecret);

      if (trimmedUrl) {
        const urlCheck = validateRelayUrl(trimmedUrl, {
          allowInsecureLan: draft.allowInsecureLan,
        });
        if (!urlCheck.ok) {
          return { ok: false as const, message: urlCheck.message };
        }
      }

      if (draft.enabled) {
        if (!trimmedUrl) {
          return {
            ok: false as const,
            message: "请填写有效的中转地址，填写完整后将自动保存并连接。",
          };
        }
        if (!hasExistingSecret && trimmedSecret.length < 8) {
          return {
            ok: false as const,
            message: "请填写至少 8 位共享密钥，填写完整后将自动保存并连接。",
          };
        }
      }

      if (trimmedSecret.length > 0 && trimmedSecret.length < 8) {
        return {
          ok: false as const,
          message: "共享密钥至少需要 8 位字符。",
        };
      }

      return {
        ok: true as const,
        payload: {
          enabled: draft.enabled,
          relayUrl: trimmedUrl,
          nodeId: draft.nodeId.trim() || undefined,
          nodeName: draft.nodeName.trim(),
          ...(trimmedSecret ? { relaySecret: trimmedSecret } : {}),
          allowInsecureLan: draft.allowInsecureLan,
        },
        committedSecret: draft.relaySecret,
      };
    },
    [],
  );

  const commitRelayPayload = useCallback(
    async (
      payload: {
        enabled: boolean;
        relayUrl: string;
        nodeId?: string;
        nodeName: string;
        relaySecret?: string;
        allowInsecureLan: boolean;
      },
      committedSecret?: string,
    ) => {
      if (!canManageRef.current) return;
      const seq = ++relaySeqRef.current;
      relayPendingRef.current = false;
      if (relaySavedClearTimerRef.current !== null) {
        window.clearTimeout(relaySavedClearTimerRef.current);
        relaySavedClearTimerRef.current = null;
      }
      if (mountedRef.current) {
        setRelayValidationHint(null);
        setRelayAutoSave({ status: "saving", error: null });
      }
      try {
        const res = await api.updateRelayConfig(payload);
        if (seq === relaySeqRef.current) {
          relayFailedPayloadRef.current = null;
          const keepTypingSecret =
            committedSecret !== undefined &&
            relayDraftRef.current.relaySecret !== committedSecret;
          relayConfigRef.current = res.config;
          if (mountedRef.current) {
            setRelayConfig(res.config);
            if (!keepTypingSecret) {
              relayDraftRef.current.relaySecret = "";
              setRelaySecretInput("");
            }
            setPairingResult(null);
            setRelayAutoSave({ status: "saved", error: null });
            relaySavedClearTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === relaySeqRef.current) {
                setRelayAutoSave({ status: "idle", error: null });
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
          const info = await api.getClientConnectInfo().catch(() => null);
          if (info && mountedRef.current) {
            setConnectInfo(info);
          }
        }
      } catch (err) {
        if (seq === relaySeqRef.current) {
          relayFailedPayloadRef.current = payload;
          const msg = err instanceof Error ? err.message : "保存中转配置失败";
          if (mountedRef.current) {
            setRelayAutoSave({ status: "error", error: msg });
          }
        }
      }
    },
    [],
  );

  const updateRelayDraft = useCallback(
    (
      patch: Partial<typeof relayDraftRef.current>,
      mode: "immediate" | "debounced",
    ) => {
      if (!canManageRef.current) return;
      const next = { ...relayDraftRef.current, ...patch };
      relayDraftRef.current = next;

      if (relaySaveTimerRef.current !== null) {
        window.clearTimeout(relaySaveTimerRef.current);
        relaySaveTimerRef.current = null;
      }

      const check = buildValidRelayPayload(next);
      if (!check.ok) {
        relayPendingRef.current = false;
        setRelayValidationHint(check.message);
        setRelayAutoSave({ status: "idle", error: null });
        return;
      }
      setRelayValidationHint(null);

      if (mode === "immediate") {
        void commitRelayPayload(check.payload, check.committedSecret);
      } else {
        relayPendingRef.current = true;
        relaySaveTimerRef.current = window.setTimeout(() => {
          relaySaveTimerRef.current = null;
          if (relayPendingRef.current) {
            const latestCheck = buildValidRelayPayload(relayDraftRef.current);
            if (latestCheck.ok) {
              void commitRelayPayload(
                latestCheck.payload,
                latestCheck.committedSecret,
              );
            } else {
              relayPendingRef.current = false;
              setRelayValidationHint(latestCheck.message);
            }
          }
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [buildValidRelayPayload, commitRelayPayload],
  );

  const flushRelaySave = useCallback(() => {
    if (relaySaveTimerRef.current !== null) {
      window.clearTimeout(relaySaveTimerRef.current);
      relaySaveTimerRef.current = null;
    }
    if (!relayPendingRef.current) return;
    const check = buildValidRelayPayload(relayDraftRef.current);
    if (check.ok) {
      void commitRelayPayload(check.payload, check.committedSecret);
    } else {
      relayPendingRef.current = false;
      setRelayValidationHint(check.message);
    }
  }, [buildValidRelayPayload, commitRelayPayload]);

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

      for (const [providerId, timerId] of Object.entries(quotaTimersRef.current)) {
        window.clearTimeout(timerId);
        if (quotaPendingRef.current[providerId] && canManageRef.current) {
          const draft = quotaDraftsRef.current[providerId];
          if (draft) {
            const built = buildQuotaPayload(draft);
            if (built.ok) {
              void api
                .updateSubscriptionQuotaConfig(providerId, built.payload)
                .catch(() => undefined);
            }
          }
        }
      }
      for (const timerId of Object.values(quotaSavedTimersRef.current)) {
        window.clearTimeout(timerId);
      }

      if (relaySaveTimerRef.current !== null) {
        window.clearTimeout(relaySaveTimerRef.current);
        relaySaveTimerRef.current = null;
      }
      if (relayPendingRef.current && canManageRef.current) {
        const check = buildValidRelayPayload(relayDraftRef.current);
        if (check.ok) {
          void api.updateRelayConfig(check.payload).catch(() => undefined);
        }
      }
      if (relaySavedClearTimerRef.current !== null) {
        window.clearTimeout(relaySavedClearTimerRef.current);
      }
      mountedRef.current = false;
    };
  }, [buildValidRelayPayload]);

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
  canManageRef.current = canManage;
  const roleLabel =
    user?.role === "admin"
      ? "管理员"
      : user?.role === "producer"
        ? "制作人"
        : "协作者";

  const activeSectionMeta = SETTINGS_SECTION_BY_ID[section];
  const activeGroupMeta = SETTINGS_GROUP_BY_ID[activeSectionMeta.groupId];
  const isSearchMode = searchQuery.trim().length > 0;

  const renderAutoSaveStatus = () => {
    if (!canManage) return null;
    if (serverAutoSave.status === "idle") return null;
    return (
      <span
        data-testid="settings-autosave-status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 text-[11px] shrink-0"
      >
        {serverAutoSave.status === "saving" && (
          <span className="inline-flex items-center gap-1 gs-text-muted">
            <StudioIcon name="loader" size="xs" spin />
            <span>保存中…</span>
          </span>
        )}
        {serverAutoSave.status === "saved" && (
          <span className="inline-flex items-center gap-1 gs-text-muted">
            <StudioIcon name="check" size="xs" />
            <span>已自动保存</span>
          </span>
        )}
        {serverAutoSave.status === "error" && (
          <span className="inline-flex items-center gap-2 text-[var(--gs-danger)]">
            <span>保存失败：{serverAutoSave.error}</span>
            <button
              type="button"
              data-testid="settings-autosave-retry-button"
              onClick={() => {
                const failed = lastFailedServerActionRef.current;
                if (failed?.kind === "settings") {
                  void commitServerSettingsPayload(failed.payload);
                } else if (failed?.kind === "catalog") {
                  void commitModelCatalogPatch(failed.body.overrides);
                }
              }}
              className="gs-btn-ghost rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
            >
              重试
            </button>
          </span>
        )}
      </span>
    );
  };

  return (
    <div
      data-testid="studio-settings-view"
      data-v3-settings="true"
      className="gs-settings-shell gs-v3-settings mx-auto w-full max-w-[1040px] min-w-0"
    >
      <SystemThemeSync />
      <div className="gs-settings-layout">
        {/* 左侧分组导航与搜索（4 组 12 分类：偏好 / 智能体 / 连接 / 工作室；窄屏自动折叠为顶部胶囊条） */}
        <aside className="gs-settings-sidebar md:sticky md:top-0">
          {onBackToSettingsHome ? (
            <button
              type="button"
              data-testid="settings-mobile-back-home"
              onClick={onBackToSettingsHome}
              className="gs-btn-ghost mb-1 inline-flex min-h-[38px] items-center gap-1 self-start rounded-lg px-2 py-1 text-[12.5px] font-medium text-[var(--gs-text-secondary)] md:hidden"
            >
              <StudioIcon name="chevron-left" size="xs" />
              <span>返回设置首页</span>
            </button>
          ) : null}
          <div className="hidden md:flex flex-col gap-1.5 pb-1">
            <button
              type="button"
              data-testid="settings-back-to-workspace"
              onClick={() => {
                if (canGoBackNavigation && goBackNavigation) {
                  goBackNavigation();
                } else {
                  setActiveTab("chat");
                }
              }}
              className="gs-v3-settings-back inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-[12px] gs-text-muted hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="chevron-left" size="xs" />
              <span>返回工作区</span>
            </button>
            <div className="px-1.5 text-[15px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
              设置
            </div>
          </div>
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
              placeholder="搜索设置"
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
                        clearSettingsAnchorId?.();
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

          {canManage && serverAutoSave.status === "error" && (
            <div
              data-testid="settings-save-error-banner"
              role="alert"
              className="gs-v3-settings-banner flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-xs"
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="gs-v3-settings-banner-dot" />
                <span className="text-[var(--gs-text)]">
                  保存失败：{serverAutoSave.error}。你的修改已保留在本地。
                </span>
              </span>
              <button
                type="button"
                data-testid="settings-save-error-retry"
                onClick={() => {
                  const failed = lastFailedServerActionRef.current;
                  if (failed?.kind === "settings") {
                    void commitServerSettingsPayload(failed.payload);
                  } else if (failed?.kind === "catalog") {
                    void commitModelCatalogPatch(failed.body.overrides);
                  }
                }}
                className="gs-btn-ghost rounded-md border px-2.5 py-1 text-[11px] font-medium"
              >
                重试保存
              </button>
            </div>
          )}

          {isSearchMode ? (
            <div
              data-testid="settings-search-results"
              className="gs-view-enter space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-2">
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]">
                    搜索「{searchQuery.trim()}」
                  </h1>
                  <p
                    data-testid="settings-search-count"
                    className="text-xs gs-text-muted"
                  >
                    找到 {searchMatches.length} 项 · 匹配「{searchQuery.trim()}」的设置分区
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
                  <div className="text-[11px] gs-text-subtle">
                    没有找到想要的？试试「模型」「中转」「头像」…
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
                        clearSettingsAnchorId?.();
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
                            {entry.groupLabel} · {entry.sectionLabel} ›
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
                className="pb-2 lg:pb-3 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="hidden lg:block text-[11px] font-medium gs-text-muted">
                      {activeGroupMeta.label}
                    </div>
                    <h1
                      data-testid="settings-section-title"
                      className="hidden lg:block text-base font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]"
                    >
                      {activeSectionMeta.label}
                    </h1>
                  </div>
                  {(section === "general" ||
                    SERVER_CONFIG_SETTINGS_SECTIONS.has(section)) &&
                    renderAutoSaveStatus()}
                </div>
                <p className="text-xs gs-text-muted">
                  {activeSectionMeta.description}
                </p>
              </header>

              {loadingData &&
                !studioSettings &&
                SERVER_CONFIG_SETTINGS_SECTIONS.has(section) && (
                  <div
                    data-testid="settings-loading-skeleton"
                    aria-busy="true"
                    aria-label="设置加载中"
                    className="gs-settings-list space-y-3 px-4 py-4"
                  >
                    <Skeleton width="38%" />
                    <Skeleton variant="rect" height={44} />
                    <Skeleton width="62%" />
                    <Skeleton variant="rect" height={44} />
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

                    <SettingsRow
                      label={
                        isCapacitorRuntime()
                          ? "待我拍板通知提醒"
                          : "待我拍板桌面提醒"
                      }
                    >
                      <button
                        type="button"
                        role="switch"
                        aria-checked={notificationsEnabled}
                        aria-label={
                          isCapacitorRuntime()
                            ? "待我拍板通知提醒"
                            : "待我拍板桌面提醒"
                        }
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

                  <SettingsSection
                    id="settings-startup-section"
                    testId="settings-startup-card"
                    title="启动偏好"
                    highlighted={highlightedAnchor === "settings-startup-section"}
                  >
                    <SettingsRow
                      testId="settings-row-startup"
                      label="启动时打开"
                      hint={
                        STARTUP_PREFERENCE_OPTIONS.find((o) => o.value === startupPref)
                          ?.hint ?? "默认回到上次打开项目的「项目看板」"
                      }
                    >
                      <StudioSelect
                        ariaLabel="启动时打开"
                        testId="settings-startup-select"
                        value={startupPref}
                        onChange={(next) => {
                          if (isStartupPreference(next)) setStartupPref(next);
                        }}
                        options={STARTUP_PREFERENCE_OPTIONS.map((o) => ({
                          value: o.value,
                          label: o.label,
                          hint: o.hint,
                        }))}
                        className="w-full sm:w-[220px] max-w-full min-w-0"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-onboarding-section"
                    testId="settings-onboarding-card"
                    title="启动引导"
                    highlighted={
                      highlightedAnchor === "settings-onboarding-section"
                    }
                  >
                    <SettingsRow
                      testId="settings-row-rerun-onboarding"
                      label="重新运行首次引导"
                      hint="不会清除现有项目与成员，仅重新走 6 步配置（账户 / AI 环境 / 外观 / 首个项目）"
                    >
                      <button
                        type="button"
                        data-testid="settings-rerun-onboarding-button"
                        onClick={() => void reopenOnboarding?.()}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-xs font-medium transition"
                      >
                        <StudioIcon name="sparkles" size="xs" />
                        <span>重新运行启动引导</span>
                      </button>
                    </SettingsRow>
                  </SettingsSection>
                </>
              )}

              {section === "appearance" && (
                <>
                  <ThemePickerSection
                    studioThemeId={studioThemeId}
                    onSelectTheme={setStudioTheme}
                    onToggleMode={toggleTheme}
                    onResetTheme={resetStudioTheme}
                    highlighted={
                      highlightedAnchor === "settings-appearance-section"
                    }
                  />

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
                        <FontPickerSelect
                          testId="settings-ui-font-select"
                          ariaLabel="界面字体"
                          domain="ui"
                          value={typography.uiFont}
                          defaultFontFamily={DEFAULT_UI_FONT_FAMILY}
                          systemFonts={systemFonts}
                          loadingSystemFonts={loadingSystemFonts}
                          onChange={(nextFamily) =>
                            setTypography({ uiFont: nextFamily })
                          }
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
                        <FontPickerSelect
                          testId="settings-chat-font-select"
                          ariaLabel="对话字体"
                          domain="chat"
                          value={typography.chatFont}
                          defaultFontFamily={DEFAULT_CHAT_FONT_FAMILY}
                          systemFonts={systemFonts}
                          loadingSystemFonts={loadingSystemFonts}
                          onChange={(nextFamily) =>
                            setTypography({ chatFont: nextFamily })
                          }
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
                        <FontPickerSelect
                          testId="settings-code-font-select"
                          ariaLabel="代码字体"
                          domain="code"
                          value={typography.codeFont}
                          defaultFontFamily={DEFAULT_CODE_FONT_FAMILY}
                          systemFonts={systemFonts}
                          loadingSystemFonts={loadingSystemFonts}
                          onChange={(nextFamily) =>
                            setTypography({ codeFont: nextFamily })
                          }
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
                          {typography.uiFont} · {typography.chatFont} ·{" "}
                          {typography.codeFont}
                        </span>
                      </div>

                      <div
                        data-testid="typography-preview-ui"
                        className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs"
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
                        className="gs-chat-prose pt-1.5 text-[var(--gs-text)]"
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
                </>
              )}

              {section === "models" && (
                <div className="space-y-6">
                  <SettingsSection
                    id="settings-dispatch-preset-section"
                    testId="settings-dispatch-preset-card"
                    title="调度策略预设"
                    help={UI_HELP_COPY.dispatchPreset}
                    highlighted={
                      highlightedAnchor === "settings-dispatch-preset-section"
                    }
                    right={
                      <StudioSelect
                        testId="settings-dispatch-preset-select"
                        ariaLabel="调度策略预设"
                        value={dispatchPreset}
                        disabled={!canManage}
                        size="sm"
                        onChange={(val) => {
                          const nextPreset = val as DispatchPreset;
                          const nextActivities =
                            nextPreset === "custom"
                              ? serverDraftRef.current.activityRouting
                              : applyPresetToActivityRouting(
                                  serverDraftRef.current.activityRouting,
                                  nextPreset,
                                );
                          setDispatchSchemaVersion(2);
                          setDispatchPreset(nextPreset);
                          setActivityRouting(nextActivities);
                          commitServerDraftPatch({
                            dispatchSchemaVersion: 2,
                            dispatchPreset: nextPreset,
                            capabilityPools: serverDraftRef.current.capabilityPools,
                            activityRouting: nextActivities,
                          });
                        }}
                        options={DISPATCH_PRESET_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                          hint: opt.description,
                        }))}
                        preferredMenuWidth={280}
                        className="w-40"
                      />
                    }
                  >
                    <div className="px-4 py-2.5 text-[11.5px] gs-text-muted leading-snug">
                      {DISPATCH_PRESET_OPTIONS.find((p) => p.value === dispatchPreset)
                        ?.description ?? DISPATCH_PRESET_OPTIONS[0]!.description}
                    </div>
                  </SettingsSection>

                  <ModelCatalogPanel
                    providers={effectiveCatalog.providers}
                    resolvedPaths={Object.fromEntries(
                      providers.map((p) => [p.id, p.resolvedPath]),
                    )}
                    models={effectiveCatalog.models}
                    overrides={effectiveCatalog.overrides}
                    canManage={canManage}
                    refreshing={refreshingProviders}
                    highlighted={
                      highlightedAnchor === "settings-cli-providers-section"
                    }
                    onRefresh={() => void handleRefreshProviders()}
                    onPatchOverride={(key, next) =>
                      commitModelCatalogPatch({ [key]: next })
                    }
                    onResetOverride={(key) =>
                      commitModelCatalogPatch({ [key]: null })
                    }
                  />

                  <CapabilityLaddersPanel
                    providers={providers}
                    providerSummaries={effectiveCatalog.providers}
                    catalogModels={effectiveCatalog.models}
                    capabilityPools={capabilityPools}
                    canManage={canManage}
                    highlighted={
                      highlightedAnchor === "settings-capability-ladders-section"
                    }
                    onChangePools={(nextPools) => {
                      setDispatchSchemaVersion(2);
                      setDispatchPreset("custom");
                      setCapabilityPools(nextPools);
                      commitServerDraftPatch({
                        dispatchSchemaVersion: 2,
                        dispatchPreset: "custom",
                        capabilityPools: nextPools,
                        activityRouting: serverDraftRef.current.activityRouting,
                      });
                    }}
                  />

                  <ActivityRoutingPanel
                    providers={providers}
                    providerSummaries={effectiveCatalog.providers}
                    catalogModels={effectiveCatalog.models}
                    capabilityPools={capabilityPools}
                    activityRouting={activityRouting}
                    modelFallbackPolicy={modelFallbackPolicy}
                    quotaCooldowns={effectiveCooldowns}
                    canManage={canManage}
                    highlighted={
                      highlightedAnchor === "settings-activity-routing-section"
                    }
                    onChangeActivityRouting={(nextActivities) => {
                      setDispatchSchemaVersion(2);
                      setDispatchPreset("custom");
                      setActivityRouting(nextActivities);
                      commitServerDraftPatch({
                        dispatchSchemaVersion: 2,
                        dispatchPreset: "custom",
                        capabilityPools: serverDraftRef.current.capabilityPools,
                        activityRouting: nextActivities,
                      });
                    }}
                    onOpenSimulator={(act) => {
                      setSimulatorActivity(act ?? "code_build");
                      setSimulatorOpen(true);
                    }}
                  />
                </div>
              )}

              {section === "templates" && (
                <div className="space-y-6">
                  <SettingsSection
                    id="settings-member-templates-section"
                    testId="settings-member-templates-card"
                    title="成员模板库"
                    bare
                    highlighted={
                      highlightedAnchor === "settings-member-templates-section"
                    }
                  >
                    <div
                      data-testid="settings-member-templates-embed"
                      className="gs-v3-settings-embed"
                    >
                      {orgFeatureFlags?.org_member_templates_v1 !== false ? (
                        <Suspense
                          fallback={
                            <div className="gs-settings-list p-4">
                              <Skeleton variant="rect" height={72} />
                            </div>
                          }
                        >
                          <MemberTemplatesView embedded />
                        </Suspense>
                      ) : (
                        <div className="px-4 py-6 text-center text-xs gs-text-muted">
                          成员模板功能已在下方「特性开关」中关闭
                        </div>
                      )}
                    </div>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-members-templates-section"
                    testId="settings-members-templates-card"
                    title="默认配置与模板库"
                    highlighted={
                      highlightedAnchor === "settings-members-templates-section"
                    }
                  >
                    <SettingsRow label="新建项目默认团队预设">
                      <StudioSelect
                        ariaLabel="新建项目默认团队预设"
                        testId="settings-org-default-template"
                        value={
                          studioSettings?.orgSettings
                            ?.defaultNewProjectOrgTemplateSlug ?? "starter-solo"
                        }
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: {
                              defaultNewProjectOrgTemplateSlug: val,
                            },
                          });
                        }}
                        options={[
                          {
                            value: "starter-solo",
                            label: "单人起步：我 + 默认总控机器人",
                          },
                          { value: "starter-blank", label: "空白项目：仅我自己" },
                        ]}
                        className="w-full sm:w-[240px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="机器人与角色模板库">
                      <button
                        type="button"
                        data-testid="settings-open-member-templates-btn"
                        onClick={() => setActiveTab("member_templates")}
                        className="gs-btn-ghost inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--gs-border-strong)] px-3 text-xs font-medium transition"
                      >
                        <StudioIcon name="users" size="xs" />
                        <span>管理模板库</span>
                      </button>
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-members-memory-section"
                    testId="settings-members-memory-card"
                    title="人设记忆与日报"
                    highlighted={
                      highlightedAnchor === "settings-members-memory-section"
                    }
                  >
                    <SettingsRow label="总控每日日报">
                      <SettingsSwitch
                        testId="settings-org-director-digest-toggle"
                        ariaLabel="总控每日日报"
                        checked={studioSettings?.orgSettings?.directorDailyDigestEnabled !== false}
                        disabled={!canManage}
                        onChange={(checked) => {
                          void commitServerSettingsPayload({
                            orgSettings: { directorDailyDigestEnabled: checked },
                          });
                        }}
                      />
                    </SettingsRow>
                    <SettingsRow label="日报推送时间">
                      <StudioSelect
                        ariaLabel="日报推送小时"
                        testId="settings-org-digest-hour"
                        value={String(studioSettings?.orgSettings?.directorDailyDigestHour ?? 9)}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: { directorDailyDigestHour: Number(val) },
                          });
                        }}
                        options={[
                          { value: "8", label: "08:00" },
                          { value: "9", label: "09:00" },
                          { value: "10", label: "10:00" },
                          { value: "18", label: "18:00" },
                          { value: "21", label: "21:00" },
                        ]}
                        className="w-full sm:w-[140px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="记忆自动整理周期">
                      <StudioSelect
                        ariaLabel="记忆自动整理周期"
                        testId="settings-org-compaction-days"
                        value={String(studioSettings?.orgSettings?.memoryCompactionIntervalDays ?? 14)}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: { memoryCompactionIntervalDays: Number(val) },
                          });
                        }}
                        options={[
                          { value: "7", label: "每 7 天" },
                          { value: "14", label: "每 14 天" },
                          { value: "30", label: "每 30 天" },
                        ]}
                        className="w-full sm:w-[140px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="导出人设档案镜像 (.gamestudio/members/)">
                      <SettingsSwitch
                        testId="settings-org-memory-mirror-toggle"
                        ariaLabel="导出人设档案镜像"
                        checked={Boolean(studioSettings?.orgSettings?.exportMemoryMirrorToWorkspace)}
                        disabled={!canManage}
                        onChange={(checked) => {
                          void commitServerSettingsPayload({
                            orgSettings: { exportMemoryMirrorToWorkspace: checked },
                          });
                        }}
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection
                    id="settings-members-guardrails-section"
                    testId="settings-members-guardrails-card"
                    title="协作规模与安全护栏"
                    highlighted={
                      highlightedAnchor === "settings-members-guardrails-section"
                    }
                  >
                    <SettingsRow label="单项目机器人上限">
                      <StudioSelect
                        ariaLabel="单项目 Bot 数量上限"
                        testId="settings-org-max-bots"
                        value={String(studioSettings?.orgSettings?.maxBots ?? 8)}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: { maxBots: Number(val) },
                          });
                        }}
                        options={[
                          { value: "1", label: "1 个" },
                          { value: "4", label: "4 个" },
                          { value: "8", label: "8 个（默认）" },
                          { value: "12", label: "12 个" },
                          { value: "16", label: "16 个" },
                        ]}
                        className="w-full sm:w-[140px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="组织汇报最大层级">
                      <StudioSelect
                        ariaLabel="组织汇报最大深度"
                        testId="settings-org-max-depth"
                        value={String(studioSettings?.orgSettings?.maxOrgDepth ?? 2)}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: { maxOrgDepth: Number(val) },
                          });
                        }}
                        options={[
                          { value: "1", label: "1 层" },
                          { value: "2", label: "2 层（默认）" },
                          { value: "3", label: "3 层" },
                          { value: "4", label: "4 层" },
                        ]}
                        className="w-full sm:w-[140px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="单机器人每日 Token 上限">
                      <StudioSelect
                        ariaLabel="单 Bot 每日 Token 上限"
                        testId="settings-org-bot-daily-tokens"
                        value={String(
                          studioSettings?.orgSettings?.guardrails?.defaultBotDailyTokens ?? 200_000,
                        )}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: {
                              guardrails: { defaultBotDailyTokens: Number(val) },
                            },
                          });
                        }}
                        options={[
                          { value: "0", label: "不限制" },
                          { value: "50000", label: "50,000" },
                          { value: "200000", label: "200,000（默认）" },
                          { value: "500000", label: "500,000" },
                          { value: "1000000", label: "1,000,000" },
                        ]}
                        className="w-full sm:w-[160px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="单机器人每日预算 (USD)">
                      <StudioSelect
                        ariaLabel="单 Bot 每日协调预算 USD"
                        testId="settings-org-bot-daily-usd"
                        value={String(
                          studioSettings?.orgSettings?.guardrails?.defaultBotDailyUsd ?? 5,
                        )}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: {
                              guardrails: { defaultBotDailyUsd: Number(val) },
                            },
                          });
                        }}
                        options={[
                          { value: "0", label: "不限制" },
                          { value: "1", label: "$1" },
                          { value: "5", label: "$5（默认）" },
                          { value: "10", label: "$10" },
                          { value: "25", label: "$25" },
                        ]}
                        className="w-full sm:w-[160px]"
                      />
                    </SettingsRow>
                    <SettingsRow label="项目级每日预算 (USD)">
                      <StudioSelect
                        ariaLabel="项目级每日协调预算 USD"
                        testId="settings-org-project-daily-usd"
                        value={String(
                          studioSettings?.orgSettings?.guardrails?.projectDailyBudgetUsd ?? 0,
                        )}
                        disabled={!canManage}
                        onChange={(val) => {
                          void commitServerSettingsPayload({
                            orgSettings: {
                              guardrails: { projectDailyBudgetUsd: Number(val) },
                            },
                          });
                        }}
                        options={[
                          { value: "0", label: "不限制（默认）" },
                          { value: "5", label: "$5" },
                          { value: "15", label: "$15" },
                          { value: "50", label: "$50" },
                          { value: "100", label: "$100" },
                        ]}
                        className="w-full sm:w-[160px]"
                      />
                    </SettingsRow>

                    <div className="border-t border-[var(--gs-hairline)] px-4 py-2.5">
                      <button
                        type="button"
                        data-testid="settings-members-advanced-toggle"
                        aria-expanded={membersAdvancedOpen}
                        onClick={() => setMembersAdvancedOpen((v) => !v)}
                        className="inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                      >
                        <StudioIcon
                          name={membersAdvancedOpen ? "chevron-down" : "chevron-right"}
                          size="xs"
                        />
                        <span>
                          {membersAdvancedOpen
                            ? "收起高级护栏与特性开关"
                            : "展开高级护栏与特性开关"}
                        </span>
                      </button>
                    </div>

                    {membersAdvancedOpen && (
                      <div className="border-t border-[var(--gs-hairline)]">
                        <SettingsRow label="消息跳数上限">
                          <StudioSelect
                            ariaLabel="消息跳数上限"
                            testId="settings-org-max-hop"
                            value={String(studioSettings?.orgSettings?.guardrails?.maxHopCount ?? 4)}
                            disabled={!canManage}
                            onChange={(val) => {
                              void commitServerSettingsPayload({
                                orgSettings: { guardrails: { maxHopCount: Number(val) } },
                              });
                            }}
                            options={[
                              { value: "2", label: "2 跳" },
                              { value: "4", label: "4 跳（默认）" },
                              { value: "6", label: "6 跳" },
                              { value: "8", label: "8 跳" },
                              { value: "10", label: "10 跳" },
                            ]}
                            className="w-full sm:w-[140px]"
                          />
                        </SettingsRow>
                        <SettingsRow label="单线程连续机器人往返上限">
                          <StudioSelect
                            ariaLabel="单线程连续 Bot 往返上限"
                            testId="settings-org-max-roundtrip"
                            value={String(
                              studioSettings?.orgSettings?.guardrails?.maxConsecutiveBotMessagesInThread ?? 6,
                            )}
                            disabled={!canManage}
                            onChange={(val) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  guardrails: { maxConsecutiveBotMessagesInThread: Number(val) },
                                },
                              });
                            }}
                            options={[
                              { value: "3", label: "3 条" },
                              { value: "6", label: "6 条（默认）" },
                              { value: "10", label: "10 条" },
                              { value: "15", label: "15 条" },
                            ]}
                            className="w-full sm:w-[140px]"
                          />
                        </SettingsRow>
                        <SettingsRow label="每机器人每小时回合上限">
                          <StudioSelect
                            ariaLabel="每 Bot 每小时回合上限"
                            testId="settings-org-turns-hour"
                            value={String(
                              studioSettings?.orgSettings?.guardrails?.maxTurnsPerBotPerHour ?? 30,
                            )}
                            disabled={!canManage}
                            onChange={(val) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  guardrails: { maxTurnsPerBotPerHour: Number(val) },
                                },
                              });
                            }}
                            options={[
                              { value: "10", label: "10 回合" },
                              { value: "20", label: "20 回合" },
                              { value: "30", label: "30 回合（默认）" },
                              { value: "60", label: "60 回合" },
                              { value: "120", label: "120 回合" },
                            ]}
                            className="w-full sm:w-[140px]"
                          />
                        </SettingsRow>
                        <SettingsRow label="每机器人每日回合上限">
                          <StudioSelect
                            ariaLabel="每 Bot 每日回合上限"
                            testId="settings-org-turns-day"
                            value={String(
                              studioSettings?.orgSettings?.guardrails?.maxTurnsPerBotPerDay ?? 300,
                            )}
                            disabled={!canManage}
                            onChange={(val) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  guardrails: { maxTurnsPerBotPerDay: Number(val) },
                                },
                              });
                            }}
                            options={[
                              { value: "50", label: "50 回合" },
                              { value: "100", label: "100 回合" },
                              { value: "300", label: "300 回合（默认）" },
                              { value: "500", label: "500 回合" },
                            ]}
                            className="w-full sm:w-[140px]"
                          />
                        </SettingsRow>
                        <SettingsRow label="抑制纯客套回复">
                          <SettingsSwitch
                            testId="settings-org-suppress-ack"
                            ariaLabel="抑制纯客套回复"
                            checked={
                              studioSettings?.orgSettings?.guardrails?.suppressBotAckOnlyMessages !== false
                            }
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  guardrails: { suppressBotAckOnlyMessages: checked },
                                },
                              });
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="默认允许 R2 只读代码摘要">
                          <SettingsSwitch
                            testId="settings-org-default-r2"
                            ariaLabel="默认允许 R2 只读代码摘要"
                            checked={Boolean(
                              studioSettings?.orgSettings?.guardrails?.defaultAllowR2CodeSummary,
                            )}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  guardrails: { defaultAllowR2CodeSummary: checked },
                                },
                              });
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="L1 独立工单自动建任务">
                          <SettingsSwitch
                            testId="settings-org-auto-item-l1-toggle"
                            ariaLabel="L1 独立工单自动建任务"
                            checked={Boolean(
                              studioSettings?.orgSettings?.autoCreateItemForL1Tickets,
                            )}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: { autoCreateItemForL1Tickets: checked },
                              });
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="成员与组织模板库开关">
                          <SettingsSwitch
                            testId="settings-org-templates-toggle"
                            ariaLabel="成员与组织模板库"
                            checked={orgFeatureFlags?.org_member_templates_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_member_templates_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="统一任务看板 (Work Items)">
                          <SettingsSwitch
                            testId="settings-org-board-toggle"
                            ariaLabel="统一任务看板"
                            checked={orgFeatureFlags?.org_work_items_board_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_work_items_board_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="甘特图时间线视图">
                          <SettingsSwitch
                            testId="settings-org-gantt-toggle"
                            ariaLabel="甘特图时间线视图"
                            checked={orgFeatureFlags?.org_gantt_view_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_gantt_view_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="成员人设与偏好档案">
                          <SettingsSwitch
                            testId="settings-org-memory-freshness-toggle"
                            ariaLabel="成员人设与偏好档案"
                            checked={orgFeatureFlags?.org_memory_freshness_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_memory_freshness_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="多 Bot 组织与汇报层级">
                          <SettingsSwitch
                            testId="settings-org-multi-bot-toggle"
                            ariaLabel="多 Bot 组织与汇报层级"
                            checked={orgFeatureFlags?.org_multi_bot_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_multi_bot_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                        <SettingsRow label="跨项目成员、自动化与外部桥接">
                          <SettingsSwitch
                            testId="settings-org-cross-project-toggle"
                            ariaLabel="跨项目成员、自动化与外部桥接"
                            checked={orgFeatureFlags?.org_cross_project_v1 !== false}
                            disabled={!canManage}
                            onChange={(checked) => {
                              void commitServerSettingsPayload({
                                orgSettings: {
                                  featureFlags: { org_cross_project_v1: checked },
                                },
                              }).then(() => refreshOrgFeatureFlags?.());
                            }}
                          />
                        </SettingsRow>
                      </div>
                    )}
                  </SettingsSection>
                </div>
              )}

              {section === "dispatch" && (
                <div className="space-y-6">
                  <SettingsSection
                    id="settings-execution-section"
                    testId="settings-execution-card"
                    title="执行与容错"
                    highlighted={
                      highlightedAnchor === "settings-execution-section"
                    }
                    right={
                      <button
                        type="button"
                        data-testid="dispatch-open-simulator-button"
                        onClick={() => {
                          setSimulatorActivity("code_build");
                          setSimulatorOpen(true);
                        }}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
                      >
                        <StudioIcon name="play" size="xs" />
                        <span>调度模拟器</span>
                      </button>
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
                          const next = val as TrustLevel;
                          setTrustLevel(next);
                          commitServerDraftPatch({ trustLevel: next });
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
                          setFastPathEnabled(checked);
                          commitServerDraftPatch({ fastPathEnabled: checked });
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
                          const next = Math.min(16, Math.max(1, nextVal));
                          setMaxConcurrentWorkers(next);
                          commitServerDraftPatch({ maxConcurrentWorkers: next });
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
                          const next = Math.min(10, Math.max(0, nextVal));
                          setMaxAutoHealRounds(next);
                          commitServerDraftPatch({ maxAutoHealRounds: next });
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
                          const next = Math.max(60, nextVal || 900);
                          setWorkerStallTimeoutSec(next);
                          commitServerDraftPatch({ workerStallTimeoutSec: next });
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
                          const next = {
                            ...serverDraftRef.current.modelFallbackPolicy,
                            crossCliConsultEnabled: checked,
                          };
                          setModelFallbackPolicy(next);
                          commitServerDraftPatch({ modelFallbackPolicy: next });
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
                          const next = {
                            ...serverDraftRef.current.modelFallbackPolicy,
                            crossCliDelegateEnabled: checked,
                          };
                          setModelFallbackPolicy(next);
                          commitServerDraftPatch({ modelFallbackPolicy: next });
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
                          const nextMode: PreMergeReviewMode =
                            val === "all" || val === "off" ? val : "graded";
                          const next = {
                            ...serverDraftRef.current.modelFallbackPolicy,
                            preMergeReviewMode: nextMode,
                            autoPreMergeReviewEnabled: nextMode !== "off",
                          };
                          setModelFallbackPolicy(next);
                          commitServerDraftPatch({ modelFallbackPolicy: next });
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
                          const next: "no_ff" | "squash" =
                            val === "squash" ? "squash" : "no_ff";
                          setMergeStrategy(next);
                          commitServerDraftPatch({ mergeStrategy: next });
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
                          setMergeAutoL0(checked);
                          commitServerDraftPatch({ mergeAutoL0: checked });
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
                          const next = val as
                            | "off"
                            | "approval_required"
                            | "auto_project";
                          setEvolutionMode(next);
                          commitServerDraftPatch({ evolutionMode: next });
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

                  <SettingsSection
                    id="settings-org-automations-section"
                    testId="settings-org-automations-card"
                    title="自动化与成本护栏"
                    bare
                    highlighted={
                      highlightedAnchor === "settings-org-automations-section"
                    }
                  >
                    {automationProjects.length === 0 ? (
                      <div
                        data-testid="settings-org-automations-empty"
                        className="gs-settings-list px-4 py-6 text-center text-xs gs-text-muted"
                      >
                        暂无项目。自动化与成本护栏按项目生效，创建项目后可在此管理。
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="gs-settings-list">
                          <SettingsRow
                            testId="settings-row-automation-project"
                            label="作用项目"
                            hint="自动化与成本护栏当前按项目生效（组织级汇总后续开放）"
                          >
                            <StudioSelect
                              ariaLabel="自动化作用项目"
                              testId="settings-automation-project-select"
                              value={effectiveAutomationProjectId}
                              onChange={(next) => setAutomationProjectId(next)}
                              options={automationProjects.map((p) => ({
                                value: p.id,
                                label: p.name,
                              }))}
                              className="w-full sm:w-[220px] max-w-full min-w-0"
                            />
                          </SettingsRow>
                        </div>
                        {effectiveAutomationProjectId ? (
                          <div
                            key={effectiveAutomationProjectId}
                            data-testid="settings-org-automations-panels"
                            className="gs-v3-settings-embed space-y-3"
                          >
                            <Suspense
                              fallback={
                                <div className="gs-settings-list p-4">
                                  <Skeleton variant="rect" height={72} />
                                </div>
                              }
                            >
                              <OrgAutomationsPanel
                                projectId={effectiveAutomationProjectId}
                                members={automationProjectMembers}
                              />
                              <OrgCostAndGuardrailsPanel
                                projectId={effectiveAutomationProjectId}
                                members={automationProjectMembers}
                              />
                            </Suspense>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </SettingsSection>
                </div>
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
                        const quotaState = quotaSaveStates[item.providerId] ?? {
                          status: "idle" as const,
                          error: null,
                        };
                        const quotaValidationErr =
                          quotaValidationErrors[item.providerId] ?? null;
                        const isClearingThis =
                          clearingQuotaProviderId === item.providerId;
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
                                    updateQuotaDraft(
                                      item.providerId,
                                      draft,
                                      { planLabel: e.target.value },
                                      "debounced",
                                    )
                                  }
                                  onBlur={() =>
                                    flushProviderQuota(item.providerId)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      flushProviderQuota(item.providerId);
                                    }
                                  }}
                                  className="gs-input h-7 w-36 rounded-lg border px-2 text-xs"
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
                                    updateQuotaDraft(
                                      item.providerId,
                                      draft,
                                      { quotaLimit: e.target.value },
                                      "debounced",
                                    )
                                  }
                                  onBlur={() =>
                                    flushProviderQuota(item.providerId)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      flushProviderQuota(item.providerId);
                                    }
                                  }}
                                  className="gs-input h-7 w-24 rounded-lg border px-2 text-xs tabular-nums"
                                />
                                <StudioSelect
                                  disabled={!canManage}
                                  ariaLabel={`${item.displayName} 计量单位`}
                                  value={draft.quotaUnit || "usd"}
                                  size="sm"
                                  onChange={(val) =>
                                    updateQuotaDraft(
                                      item.providerId,
                                      draft,
                                      {
                                        quotaUnit: val as
                                          | "usd"
                                          | "tokens"
                                          | "requests"
                                          | "credits"
                                          | "percent",
                                      },
                                      "immediate",
                                    )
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
                                    updateQuotaDraft(
                                      item.providerId,
                                      draft,
                                      {
                                        resetCycle: val as
                                          | "hourly"
                                          | "rolling_5h"
                                          | "daily"
                                          | "weekly"
                                          | "monthly"
                                          | "billing_cycle"
                                          | "unknown",
                                      },
                                      "immediate",
                                    )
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
                                  <div className="flex items-center gap-2 ml-auto">
                                    <span
                                      data-testid={`settings-quota-status-${item.providerId}`}
                                      aria-live="polite"
                                      className="inline-flex items-center gap-1.5 text-[10.5px] gs-text-muted"
                                    >
                                      {quotaState.status === "saving" && (
                                        <>
                                          <StudioIcon name="loader" size="xs" spin />
                                          <span>保存中…</span>
                                        </>
                                      )}
                                      {quotaState.status === "saved" && (
                                        <>
                                          <StudioIcon name="check" size="xs" />
                                          <span>已自动保存</span>
                                        </>
                                      )}
                                      {quotaState.status === "error" && (
                                        <span className="inline-flex items-center gap-1.5 text-[var(--gs-danger)]">
                                          <span>
                                            {quotaValidationErr ??
                                              `保存失败：${quotaState.error}`}
                                          </span>
                                          {!quotaValidationErr && (
                                            <button
                                              type="button"
                                              data-testid={`settings-quota-retry-${item.providerId}`}
                                              onClick={() =>
                                                void commitProviderQuota(
                                                  item.providerId,
                                                  quotaDraftsRef.current[
                                                    item.providerId
                                                  ] ?? draft,
                                                  false,
                                                )
                                              }
                                              className="gs-btn-ghost rounded border px-1.5 py-0.5 text-[10px] font-medium"
                                            >
                                              重试
                                            </button>
                                          )}
                                        </span>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={
                                        isClearingThis ||
                                        quotaState.status === "saving"
                                      }
                                      onClick={() =>
                                        void commitProviderQuota(
                                          item.providerId,
                                          draft,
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

                  <SettingsSection
                    id="settings-quota-cooldowns-section"
                    testId="settings-quota-cooldowns-card"
                    title="限额冷却池"
                    help={UI_HELP_COPY.quotaCooldownPool}
                    highlighted={
                      highlightedAnchor === "settings-quota-cooldowns-section"
                    }
                  >
                    {effectiveCooldowns.length === 0 ? (
                      <div className="px-4 py-3 text-xs gs-text-muted">
                        当前无处于冷却期的订阅池
                      </div>
                    ) : (
                      effectiveCooldowns.map((cd) => {
                        const remainMin = Math.max(
                          1,
                          Math.ceil((cd.cooldownUntil - Date.now()) / 60_000),
                        );
                        return (
                          <div
                            key={cd.quotaPoolKey}
                            data-testid={`settings-cooldown-row-${cd.quotaPoolKey}`}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="font-mono font-medium text-[var(--gs-text-strong)] truncate">
                                  {cd.quotaPoolKey}
                                </span>
                                <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[10px]">
                                  约 {remainMin} 分钟
                                </span>
                                {cd.resetHint && (
                                  <span className="text-[10.5px] gs-text-muted">
                                    {cd.resetHint}
                                  </span>
                                )}
                              </div>
                              {cd.lastError && (
                                <div className="text-[11px] gs-text-muted truncate max-w-[520px]">
                                  {cd.lastError}
                                </div>
                              )}
                            </div>
                            {canManage && (
                              <button
                                type="button"
                                data-testid={`settings-quota-cooldown-reset-${cd.quotaPoolKey}`}
                                disabled={clearingCooldownPool === cd.quotaPoolKey}
                                onClick={async () => {
                                  if (typeof api.clearQuotaCooldown !== "function") return;
                                  setClearingCooldownPool(cd.quotaPoolKey);
                                  try {
                                    const res = await api.clearQuotaCooldown(
                                      cd.quotaPoolKey,
                                    );
                                    setCooldownsOverride(res.cooldowns);
                                    if (typeof api.getSubscriptionUsage === "function") {
                                      const usageRes = await api.getSubscriptionUsage();
                                      if (usageRes?.usage) {
                                        setSubscriptionUsageSnapshot(usageRes.usage);
                                      }
                                    }
                                    setNotice(`已解除订阅池「${cd.quotaPoolKey}」冷却。`);
                                  } catch (err) {
                                    setError(
                                      err instanceof Error ? err.message : "解除冷却失败",
                                    );
                                  } finally {
                                    setClearingCooldownPool(null);
                                  }
                                }}
                                className="gs-btn-ghost shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                              >
                                {clearingCooldownPool === cd.quotaPoolKey
                                  ? "解除中…"
                                  : "解除冷却"}
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </SettingsSection>

                  <div className="space-y-6">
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
                        hint={
                          dailyBudgetError ? (
                            <span
                              data-testid="settings-daily-budget-error"
                              className="text-[var(--gs-danger)]"
                            >
                              {dailyBudgetError}
                            </span>
                          ) : undefined
                        }
                      >
                        <input
                          type="number"
                          data-testid="settings-daily-budget-input"
                          aria-label="每日预算 USD"
                          step="0.5"
                          min={0}
                          max={10000}
                          disabled={!canManage}
                          value={dailyBudgetInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setDailyBudgetInput(raw);
                            if (raw.trim() === "") {
                              setDailyBudgetError(null);
                              commitServerDraftPatch(
                                { dailyBudgetUsd: 0 },
                                "debounced",
                              );
                              return;
                            }
                            const num = Number(raw);
                            if (!Number.isFinite(num) || num < 0 || num > 10000) {
                              setDailyBudgetError("请输入 0 ~ 10000 之间的数字");
                              return;
                            }
                            setDailyBudgetError(null);
                            commitServerDraftPatch(
                              { dailyBudgetUsd: num },
                              "debounced",
                            );
                          }}
                          onBlur={() => {
                            if (!dailyBudgetError) {
                              flushPendingServerSave();
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (!dailyBudgetError) {
                                flushPendingServerSave();
                              }
                            }
                          }}
                          className="gs-input h-8 w-28 rounded-lg border px-2.5 text-right text-xs tabular-nums"
                        />
                      </SettingsRow>
                    </SettingsSection>

                    <SettingsSection
                      id="settings-org-budget-link-section"
                      testId="settings-org-budget-link-card"
                      title="多机器人协调预算护栏"
                    >
                      <SettingsRow label="机器人每日 Token / 预算护栏已统一收口至「工作室 · 成员模板」">
                        <button
                          type="button"
                          data-testid="settings-quotas-go-members-btn"
                          onClick={() => setSection("templates")}
                          className="gs-btn-ghost inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--gs-border)] px-3 text-xs font-medium"
                        >
                          <span>前往成员模板</span>
                          <StudioIcon name="chevron-right" size="xs" />
                        </button>
                      </SettingsRow>
                    </SettingsSection>

                    <SettingsSection
                      id="settings-model-failover-section"
                      testId="settings-model-failover-card"
                      title="回退与容灾策略"
                      highlighted={
                        highlightedAnchor === "settings-model-failover-section"
                      }
                    >
                      <SettingsRow
                        label="启用限额自动回退"
                        help={UI_HELP_COPY.quotaFailover}
                        helpTestId="settings-help-quota-failover"
                      >
                        <SettingsSwitch
                          testId="settings-failover-enabled"
                          ariaLabel="启用限额自动回退"
                          checked={modelFallbackPolicy.enabled}
                          disabled={!canManage}
                          onChange={(checked) => {
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              enabled: checked,
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="同款模型跨 CLI 接力"
                        help={UI_HELP_COPY.crossCliRelay}
                      >
                        <SettingsSwitch
                          testId="settings-failover-cross-cli"
                          ariaLabel="同款模型跨 CLI 接力"
                          checked={
                            modelFallbackPolicy.autoSameModelCrossProvider
                          }
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              autoSameModelCrossProvider: checked,
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="严格能力与档位保护"
                        help={UI_HELP_COPY.strictTierFloor}
                      >
                        <SettingsSwitch
                          testId="settings-failover-strict-floor"
                          ariaLabel="严格能力与档位保护"
                          checked={modelFallbackPolicy.strictCapabilityFloor}
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              strictCapabilityFloor: checked,
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="同档耗尽时允许向上借档"
                        help={UI_HELP_COPY.upwardTierBorrow}
                      >
                        <SettingsSwitch
                          testId="settings-failover-upward-borrow"
                          ariaLabel="同档耗尽时允许向上借档"
                          checked={modelFallbackPolicy.allowUpwardTierBorrow}
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              allowUpwardTierBorrow: checked,
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
                          }}
                        />
                      </SettingsRow>

                      <SettingsRow
                        label="连续 429 限流自动视同冷却"
                        help={UI_HELP_COPY.repeated429Cooldown}
                      >
                        <SettingsSwitch
                          testId="settings-failover-429-cooldown"
                          ariaLabel="连续 429 限流自动视同冷却"
                          checked={
                            modelFallbackPolicy.treatRepeatedRateLimitAsCooldown
                          }
                          disabled={!canManage || !modelFallbackPolicy.enabled}
                          onChange={(checked) => {
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              treatRepeatedRateLimitAsCooldown: checked,
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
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
                            const next = {
                              ...serverDraftRef.current.modelFallbackPolicy,
                              safetyBufferPercent: Number(val),
                            };
                            setModelFallbackPolicy(next);
                            commitServerDraftPatch({ modelFallbackPolicy: next });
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

                      <SettingsRow
                        label="能力档位梯队"
                        hint="首选模型与有序回退链已统一收口至「CLI 与模型」的 5 条能力档位梯队"
                      >
                        <button
                          type="button"
                          data-testid="settings-goto-capability-ladders"
                          onClick={() => {
                            setSection("models");
                            setLocalAnchorId("settings-capability-ladders-section");
                          }}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium"
                        >
                          <span>前往调整能力梯队</span>
                          <StudioIcon name="arrow-right" size="xs" />
                        </button>
                      </SettingsRow>
                    </SettingsSection>
                  </div>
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
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium hover:text-[var(--gs-danger)] disabled:opacity-50"
                            >
                              <StudioIcon name="trash" size="xs" />
                              <span>撤销</span>
                            </button>
                          </div>
                        ))
                      ))}
                  </SettingsSection>

                  <div>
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
                          {relayAutoSave.status !== "idle" && (
                            <span
                              data-testid="relay-autosave-status"
                              aria-live="polite"
                              className="inline-flex items-center gap-1.5 text-[11px] shrink-0"
                            >
                              {relayAutoSave.status === "saving" && (
                                <span className="inline-flex items-center gap-1 gs-text-muted">
                                  <StudioIcon name="loader" size="xs" spin />
                                  <span>保存中…</span>
                                </span>
                              )}
                              {relayAutoSave.status === "saved" && (
                                <span className="inline-flex items-center gap-1 gs-text-muted">
                                  <StudioIcon name="check" size="xs" />
                                  <span>已自动保存</span>
                                </span>
                              )}
                              {relayAutoSave.status === "error" && (
                                <span className="inline-flex items-center gap-1.5 text-[var(--gs-danger)]">
                                  <span>保存失败</span>
                                  <button
                                    type="button"
                                    data-testid="relay-autosave-retry-button"
                                    onClick={() => {
                                      if (relayFailedPayloadRef.current) {
                                        void commitRelayPayload(
                                          relayFailedPayloadRef.current,
                                        );
                                      }
                                    }}
                                    className="gs-btn-ghost rounded border px-1.5 py-0.5 text-[10px] font-medium"
                                  >
                                    重试
                                  </button>
                                </span>
                              )}
                            </span>
                          )}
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

                      {relayAutoSave.status === "error" && relayAutoSave.error && (
                        <div
                          data-testid="relay-autosave-error"
                          className="gs-callout-danger px-4 py-2 text-[11px]"
                        >
                          {relayAutoSave.error}
                        </div>
                      )}

                      {relayValidationHint && (
                        <div
                          data-testid="relay-inline-validation"
                          className="gs-callout-warning px-4 py-2 text-[11px]"
                        >
                          {relayValidationHint}
                        </div>
                      )}

                      <SettingsRow label="启用外网中转">
                        <SettingsSwitch
                          testId="relay-enabled-toggle"
                          ariaLabel="启用外网中转"
                          checked={relayEnabled}
                          disabled={!canManage}
                          onChange={(checked) => {
                            setRelayEnabled(checked);
                            updateRelayDraft({ enabled: checked }, "immediate");
                          }}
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
                          onChange={(e) => {
                            const val = e.target.value;
                            setRelayUrlInput(val);
                            updateRelayDraft({ relayUrl: val }, "debounced");
                          }}
                          onBlur={flushRelaySave}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              flushRelaySave();
                            }
                          }}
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
                          onChange={(e) => {
                            const val = e.target.value;
                            setRelayNodeIdInput(val);
                            updateRelayDraft({ nodeId: val }, "debounced");
                          }}
                          onBlur={flushRelaySave}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              flushRelaySave();
                            }
                          }}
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
                          onChange={(e) => {
                            const val = e.target.value;
                            setRelayNodeNameInput(val);
                            updateRelayDraft({ nodeName: val }, "debounced");
                          }}
                          onBlur={flushRelaySave}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              flushRelaySave();
                            }
                          }}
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
                          onChange={(e) => {
                            const val = e.target.value;
                            setRelaySecretInput(val);
                            updateRelayDraft({ relaySecret: val }, "debounced");
                          }}
                          onBlur={flushRelaySave}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              flushRelaySave();
                            }
                          }}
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
                          onChange={(checked) => {
                            setRelayAllowLanInput(checked);
                            updateRelayDraft(
                              { allowInsecureLan: checked },
                              "immediate",
                            );
                          }}
                        />
                      </SettingsRow>

                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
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
                              className="gs-callout-success flex flex-col gap-3 px-4 py-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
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
                              <div className="w-full border-t border-[var(--gs-border)] pt-2">
                                <PairingQrCodeCard
                                  pairingString={pairingResult.pairingString}
                                  title="手机扫码配对"
                                  subtitle="移动端在登录页「配对」拍照、选图或扫码即可自动填入配置"
                                  size={156}
                                  onCopy={copyText}
                                  testIdPrefix="relay-pairing-qr"
                                />
                              </div>
                            </div>
                          )}

                          {!pairingResult &&
                            relayConfig?.relayUrl &&
                            relayConfig?.nodeId &&
                            relayConfig?.clientAccessToken && (
                              <SettingsRow
                                label="扫码配对"
                                hint="生成本机外网中转配对二维码供手机端扫描"
                              >
                                <PairingQrCodeCard
                                  pairingString={encodeRelayPairingString({
                                    relayUrl: relayConfig.relayUrl,
                                    nodeId: relayConfig.nodeId,
                                    relayToken: relayConfig.clientAccessToken,
                                    nodeName: relayConfig.nodeName || undefined,
                                    allowInsecureLan:
                                      relayConfig.allowInsecureLan,
                                  })}
                                  collapsible
                                  defaultExpanded={false}
                                  toggleLabel="显示配对二维码"
                                  title="当前节点配对二维码"
                                  subtitle="使用移动端「配对」扫码或选图识别后，输入登录口令即可接入"
                                  size={156}
                                  onCopy={copyText}
                                  testIdPrefix="relay-config-qr"
                                />
                              </SettingsRow>
                            )}
                        </>
                      )}
                    </SettingsSection>
                  </div>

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

              {section === "studio_members" && (
                <div className="space-y-6">
                  <SettingsSection
                    id="settings-studio-members-section"
                    testId="settings-studio-members-card"
                    title="跨项目成员"
                    bare
                    highlighted={
                      highlightedAnchor === "settings-studio-members-section"
                    }
                    right={
                      can("user_manage") ? (
                        <button
                          type="button"
                          data-testid="settings-open-users-rbac"
                          onClick={() => setActiveTab("users")}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
                        >
                          <StudioIcon name="shield" size="xs" />
                          <span>用户与权限</span>
                        </button>
                      ) : undefined
                    }
                  >
                    <div
                      data-testid="settings-studio-members-embed"
                      className="gs-v3-settings-embed"
                    >
                      <Suspense
                        fallback={
                          <div className="gs-settings-list p-4">
                            <Skeleton variant="rect" height={72} />
                          </div>
                        }
                      >
                        <StudioMembersPanel />
                      </Suspense>
                    </div>
                  </SettingsSection>
                </div>
              )}

              {section === "channels" && (
                <div className="space-y-6">
                  <SettingsSection
                    id="settings-org-channels-section"
                    testId="settings-org-channels-card"
                    title="外部渠道与 Orca 桥接"
                    bare
                    highlighted={highlightedAnchor === "settings-org-channels-section"}
                  >
                    <div
                      data-testid="settings-org-channels-embed"
                      className="gs-v3-settings-embed"
                    >
                      <Suspense
                        fallback={
                          <div className="gs-settings-list p-4">
                            <Skeleton variant="rect" height={72} />
                          </div>
                        }
                      >
                        <OrgExternalChannelsPanel />
                      </Suspense>
                    </div>
                  </SettingsSection>
                </div>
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
                        <UserAvatar
                          user={user}
                          size="lg"
                          testId="settings-account-avatar"
                        />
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
                          className="gs-btn-ghost rounded-lg px-2.5 py-1 text-[11px] font-medium"
                        >
                          立即修改
                        </button>
                      </div>
                    )}
                  </SettingsSection>

                  {user && (
                    <SettingsSection
                      id="settings-avatar-section"
                      testId="settings-avatar-card"
                      title="个人头像"
                      highlighted={
                        highlightedAnchor === "settings-avatar-section"
                      }
                    >
                      <div className="px-4 py-3.5">
                        <AvatarPicker
                          user={user}
                          onUserUpdated={(updated) => setUser?.(updated)}
                          onNotice={(msg) => {
                            setError(null);
                            setNotice(msg);
                          }}
                          onError={(msg) => {
                            setNotice(null);
                            setError(msg);
                          }}
                        />
                      </div>
                    </SettingsSection>
                  )}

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

      {simulatorOpen && (
        <Suspense fallback={null}>
          <DispatchSimulatorDialog
            open={simulatorOpen}
            initialActivity={simulatorActivity}
            providers={effectiveCatalog.providers}
            models={effectiveCatalog.models}
            onClose={() => setSimulatorOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
