import { useMemo, useState } from "react";
import {
  DISPATCH_ACTIVITY_IDS,
  DISPATCH_ACTIVITY_PROFILES,
  normalizeLegacyModelSelection,
  type DispatchActivityId,
  type EffectiveModelCatalogEntry,
  type ModelFallbackPolicy,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type QuotaPoolCooldown,
  type TaskDifficulty,
} from "@gamestudio/protocol";
import type {
  DiscoveredProviderInfo,
  ProviderCatalogSummary,
} from "../../lib/api";
import {
  TASK_DIFFICULTY_LABELS,
  computeActivityEffectivePreview,
  getModelCapabilityShortLabel,
} from "../../lib/capability-dispatch-ui";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import {
  ModelEffortSelect,
  ModelSelect,
  SettingsSection,
  SettingsSwitch,
  sanitizeCleanBaseModels,
} from "./SettingsControls";

export interface ActivityRoutingPanelProps {
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  providerSummaries: ReadonlyArray<ProviderCatalogSummary>;
  catalogModels: ReadonlyArray<EffectiveModelCatalogEntry>;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelFallbackPolicy: ModelFallbackPolicy;
  quotaCooldowns?: ReadonlyArray<QuotaPoolCooldown>;
  canManage: boolean;
  highlighted?: boolean;
  onChangeActivityRouting: (next: NormalizedActivityRoutingConfig) => void;
  onOpenSimulator: (activity?: DispatchActivityId) => void;
}

const DIFFICULTY_OPTIONS: ReadonlyArray<{ value: TaskDifficulty; label: string }> = [
  { value: "low", label: TASK_DIFFICULTY_LABELS.low },
  { value: "medium", label: TASK_DIFFICULTY_LABELS.medium },
  { value: "high", label: TASK_DIFFICULTY_LABELS.high },
];

export function ActivityRoutingPanel({
  providers,
  providerSummaries,
  catalogModels,
  capabilityPools,
  activityRouting,
  modelFallbackPolicy,
  quotaCooldowns = [],
  canManage,
  highlighted = false,
  onChangeActivityRouting,
  onOpenSimulator,
}: ActivityRoutingPanelProps) {
  const [expandedActivities, setExpandedActivities] = useState<Record<string, boolean>>({});
  const allExpanded = DISPATCH_ACTIVITY_IDS.every((id) => Boolean(expandedActivities[id]));

  const knownProviderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of providers) ids.add(p.id);
    for (const id of DISPATCH_ACTIVITY_IDS) {
      const rule = activityRouting[id];
      if (rule?.preferredTarget?.providerId) ids.add(rule.preferredTarget.providerId);
      for (const ap of rule?.allowedProviders ?? []) {
        if (ap) ids.add(ap);
      }
    }
    return Array.from(ids);
  }, [providers, activityRouting]);

  const providerLabel = (id: string) => {
    const found = providers.find((p) => p.id === id);
    if (!found) return id;
    return found.available ? found.displayName : `${found.displayName} (未就绪)`;
  };

  const resolveEffortView = (
    providerId: string,
    rawModelId: string,
    rawEffort: string | undefined,
  ) => {
    const prov = providers.find((p) => p.id === providerId);
    const cleanModels = sanitizeCleanBaseModels(prov?.models ?? []);
    const normalized = normalizeLegacyModelSelection(
      rawModelId,
      rawEffort ?? "",
      cleanModels,
    );
    const matched = normalized.matchedModel;
    const supportedEfforts = matched?.supportedEfforts;
    const hasEfforts = Boolean(supportedEfforts && supportedEfforts.length > 0);
    const hasAnyEffortMeta = Boolean(
      prov?.supportsEffort ||
        prov?.thoughtConfigOptionId ||
        cleanModels.some((m) => (m.supportedEfforts?.length ?? 0) > 0),
    );
    return {
      displayModelId: normalized.modelId,
      displayEffort: normalized.effort,
      supportedEfforts,
      defaultEffort: matched?.defaultEffort ?? null,
      isModelExplicitlyUnsupported: Boolean(
        matched && hasAnyEffortMeta && !hasEfforts,
      ),
    };
  };

  const reconcileEffort = (
    currentEffort: string | undefined,
    providerId: string,
    nextModelId: string,
  ): string => {
    const clean = (currentEffort ?? "").trim();
    if (!clean) return "";
    const prov = providers.find((p) => p.id === providerId);
    const cleanModels = sanitizeCleanBaseModels(prov?.models ?? []);
    const target = cleanModels.find((m) => m.id === nextModelId.trim());
    if (!target) return clean;
    const efforts = target.supportedEfforts;
    if (!efforts || efforts.length === 0) return "";
    const found = efforts.find(
      (opt) => opt.value.toLowerCase() === clean.toLowerCase(),
    );
    return found ? found.value : "";
  };

  const updateRule = (
    actId: DispatchActivityId,
    updater: (prev: NormalizedActivityRoutingConfig[DispatchActivityId]) => NormalizedActivityRoutingConfig[DispatchActivityId],
  ) => {
    const current = activityRouting[actId];
    onChangeActivityRouting({
      ...activityRouting,
      [actId]: updater(current),
    });
  };

  const toggleAllExpanded = () => {
    if (allExpanded) {
      setExpandedActivities({});
    } else {
      const next: Record<string, boolean> = {};
      for (const id of DISPATCH_ACTIVITY_IDS) next[id] = true;
      setExpandedActivities(next);
    }
  };

  return (
    <SettingsSection
      id="settings-activity-routing-section"
      testId="settings-activity-routing-card"
      title="任务活动路由"
      help={UI_HELP_COPY.activityRouting}
      highlighted={highlighted}
      right={
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="settings-activity-expand-all"
            onClick={toggleAllExpanded}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
          >
            <StudioIcon name="sliders" size="xs" />
            <span>{allExpanded ? "收起覆写" : "展开覆写"}</span>
          </button>
          <button
            type="button"
            data-testid="open-dispatch-simulator-button"
            onClick={() => onOpenSimulator("code_build")}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
          >
            <StudioIcon name="play" size="xs" />
            <span>调度模拟</span>
          </button>
        </div>
      }
    >
      <div className="hidden md:grid grid-cols-[minmax(150px,1.2fr)_minmax(115px,1fr)_88px_minmax(170px,1.5fr)_auto] items-center gap-3 px-4 py-2 text-[10.5px] font-medium gs-text-muted">
        <span>任务活动</span>
        <span>必需能力</span>
        <span>默认难度</span>
        <span>当前生效链路</span>
        <span className="text-right pr-1">覆写</span>
      </div>

      {DISPATCH_ACTIVITY_IDS.map((actId) => {
        const profile = DISPATCH_ACTIVITY_PROFILES[actId];
        const rule = activityRouting[actId] ?? {
          enabled: true,
          defaultDifficulty: profile.defaultDifficulty,
        };
        const preview = computeActivityEffectivePreview({
          activity: actId,
          providers: providerSummaries,
          models: catalogModels,
          capabilityPools,
          activityRouting,
          policy: modelFallbackPolicy,
          quotaCooldowns,
        });
        const isExpanded = Boolean(expandedActivities[actId]);
        const hasOverride =
          Boolean(rule.preferredTarget?.providerId) ||
          Boolean(rule.allowedProviders && rule.allowedProviders.length > 0) ||
          rule.enabled === false;
        const prefProv = rule.preferredTarget?.providerId ?? "";
        const prefModel = rule.preferredTarget?.modelId ?? "";
        const prefEffort = rule.preferredTarget?.effort ?? "";
        const prefView = resolveEffortView(prefProv, prefModel, prefEffort);
        const prefModels = prefProv
          ? providers.find((p) => p.id === prefProv)?.models ?? []
          : [];

        return (
          <div
            key={actId}
            data-testid={`settings-activity-row-${actId}`}
            className="px-3.5 py-2.5 sm:px-4 space-y-2 text-xs min-w-0"
          >
            <div className="grid grid-cols-1 md:grid-cols-[minmax(150px,1.2fr)_minmax(115px,1fr)_88px_minmax(170px,1.5fr)_auto] items-start md:items-center gap-2.5 md:gap-3 min-w-0">
              <div className="min-w-0 space-y-0.5">
                <div
                  title={profile.description}
                  className="font-medium text-[var(--gs-text-strong)] truncate"
                >
                  {profile.label}
                </div>
                <div className="text-[10.5px] gs-text-muted truncate md:hidden">
                  {profile.description}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 min-w-0">
                {profile.requiredCapabilities.map((cap) => (
                  <span
                    key={cap}
                    className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] leading-4"
                  >
                    {getModelCapabilityShortLabel(cap)}
                  </span>
                ))}
                {actId === "verify_review" && (
                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] leading-4">
                    异构
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 md:block md:w-[88px] md:shrink-0">
                <span className="text-[11px] gs-text-muted shrink-0 md:hidden">
                  默认难度
                </span>
                <div className="w-[104px] md:w-full shrink-0">
                  <StudioSelect
                    testId={`settings-activity-difficulty-${actId}`}
                    ariaLabel={`${profile.label} 默认难度`}
                    value={rule.defaultDifficulty}
                    disabled={!canManage}
                    size="sm"
                    onChange={(nextDiff) =>
                      updateRule(actId, (prev) => ({
                        ...prev,
                        defaultDifficulty: nextDiff as TaskDifficulty,
                      }))
                    }
                    options={DIFFICULTY_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    className="w-full"
                  />
                </div>
              </div>

              <div
                data-testid={`settings-activity-preview-${actId}`}
                className="min-w-0 text-[11px] leading-snug space-y-0.5"
              >
                <div className="text-[10.5px] gs-text-muted md:hidden">
                  当前生效链路
                </div>
                {preview.disabled ? (
                  <span className="gs-text-muted">已停用自定义路由（自动梯队）</span>
                ) : preview.primary ? (
                  <>
                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                      <span className="font-medium text-[var(--gs-text)] truncate max-w-full sm:max-w-[180px]">
                        {preview.primary.providerShortLabel}/{preview.primary.modelDisplayName}
                        {preview.primary.effort ? ` (${preview.primary.effort})` : ""}
                      </span>
                      {preview.primary.viaImageTool && (
                        <span className="gs-badge gs-badge-neutral px-1 py-0 text-[9.5px] leading-4">
                          CLI生图
                        </span>
                      )}
                      {actId === "image_create" && !preview.primary.viaImageTool && (
                        <span className="gs-badge gs-badge-neutral px-1 py-0 text-[9.5px] leading-4">
                          原生生图
                        </span>
                      )}
                      {preview.fallback && (
                        <>
                          <StudioIcon
                            name="arrow-right"
                            size="xs"
                            tone="muted"
                            className="shrink-0"
                          />
                          <span className="gs-text-muted truncate max-w-full sm:max-w-[140px]">
                            {preview.fallback.providerShortLabel}/{preview.fallback.modelDisplayName}
                          </span>
                        </>
                      )}
                    </div>
                    {preview.warning && (
                      <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[9.5px] leading-4">
                        {preview.warning}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] leading-tight">
                    {preview.warning || "暂无合格模型"}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-end gap-1 shrink-0">
                <button
                  type="button"
                  data-testid={`settings-activity-override-toggle-${actId}`}
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedActivities((prev) => ({
                      ...prev,
                      [actId]: !prev[actId],
                    }))
                  }
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap"
                >
                  <StudioIcon
                    name={isExpanded ? "chevron-down" : "chevron-right"}
                    size="xs"
                  />
                  <span>{hasOverride ? "已覆写" : "覆写"}</span>
                </button>
              </div>
            </div>

            {isExpanded && (
              <div
                data-testid={`settings-activity-override-panel-${actId}`}
                className="rounded-lg bg-[var(--gs-surface-subtle)] p-3 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--gs-text)]">
                    启用此活动自定义规则
                  </span>
                  <SettingsSwitch
                    testId={`settings-activity-enabled-${actId}`}
                    ariaLabel={`启用 ${profile.label} 规则`}
                    checked={rule.enabled !== false}
                    disabled={!canManage}
                    onChange={(checked) =>
                      updateRule(actId, (prev) => ({
                        ...prev,
                        enabled: checked,
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] gs-text-muted">
                      首选目标偏置（仅首次派单生效；重试升档与限额回退时自动跳过并走能力梯队）
                    </span>
                    {canManage && rule.preferredTarget?.providerId && (
                      <button
                        type="button"
                        data-testid={`settings-activity-preferred-clear-${actId}`}
                        onClick={() =>
                          updateRule(actId, (prev) => ({
                            ...prev,
                            preferredTarget: null,
                          }))
                        }
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px]"
                      >
                        <StudioIcon name="close" size="xs" />
                        <span>清除首选</span>
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[140px] sm:max-w-[180px]">
                      <StudioSelect
                        testId={`settings-activity-preferred-provider-${actId}`}
                        ariaLabel={`${profile.label} 首选 CLI`}
                        value={prefProv}
                        disabled={!canManage || rule.enabled === false}
                        size="sm"
                        onChange={(nextProv) => {
                          if (!nextProv) {
                            updateRule(actId, (prev) => ({
                              ...prev,
                              preferredTarget: null,
                            }));
                            return;
                          }
                          const sameProv = nextProv === prefProv;
                          const nextModel = sameProv ? prefView.displayModelId : "";
                          const nextEffort = sameProv
                            ? reconcileEffort(prefView.displayEffort, nextProv, nextModel)
                            : "";
                          updateRule(actId, (prev) => ({
                            ...prev,
                            preferredTarget: nextEffort
                              ? { providerId: nextProv, modelId: nextModel, effort: nextEffort }
                              : { providerId: nextProv, modelId: nextModel },
                          }));
                        }}
                        options={[
                          { value: "", label: "跟随能力梯队" },
                          ...knownProviderIds.map((id) => ({
                            value: id,
                            label: providerLabel(id),
                          })),
                        ]}
                        className="w-full"
                      />
                    </div>
                    <div className="flex-[1.5] min-w-[160px]">
                      <ModelSelect
                        testId={`settings-activity-preferred-model-${actId}`}
                        ariaLabel={`${profile.label} 首选模型`}
                        value={prefView.displayModelId}
                        models={prefModels}
                        emptyLabel="CLI 默认"
                        disabled={!canManage || rule.enabled === false || !prefProv}
                        size="sm"
                        onChange={(nextModel) => {
                          if (!prefProv) return;
                          const nextEffort = reconcileEffort(
                            prefView.displayEffort,
                            prefProv,
                            nextModel,
                          );
                          updateRule(actId, (prev) => ({
                            ...prev,
                            preferredTarget: nextEffort
                              ? { providerId: prefProv, modelId: nextModel, effort: nextEffort }
                              : { providerId: prefProv, modelId: nextModel },
                          }));
                        }}
                        className="w-full"
                      />
                    </div>
                    <div className="w-[108px] shrink-0">
                      <ModelEffortSelect
                        testId={`settings-activity-preferred-effort-${actId}`}
                        ariaLabel={`${profile.label} 首选推理强度`}
                        value={prefView.displayEffort}
                        supportedEfforts={prefView.supportedEfforts}
                        defaultEffort={prefView.defaultEffort}
                        isModelExplicitlyUnsupported={
                          prefView.isModelExplicitlyUnsupported
                        }
                        emptyLabel="默认"
                        unsupportedLabel="无强度"
                        disabled={!canManage || rule.enabled === false || !prefProv}
                        size="sm"
                        onChange={(nextEffort) => {
                          if (!prefProv) return;
                          updateRule(actId, (prev) => ({
                            ...prev,
                            preferredTarget: nextEffort
                              ? {
                                  providerId: prefProv,
                                  modelId: prefView.displayModelId,
                                  effort: nextEffort,
                                }
                              : {
                                  providerId: prefProv,
                                  modelId: prefView.displayModelId,
                                },
                          }));
                        }}
                        className="w-full"
                      />
                    </div>
                  </div>
                </div>

                {knownProviderIds.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] gs-text-muted">
                      限定允许的 CLI（都不勾选表示允许全部可用 CLI）
                    </div>
                    <div
                      data-testid={`settings-activity-allowed-providers-${actId}`}
                      className="flex flex-wrap gap-x-4 gap-y-1.5"
                    >
                      {knownProviderIds.map((provId) => {
                        const allowedList = rule.allowedProviders ?? [];
                        const checked = allowedList.includes(provId);
                        return (
                          <label
                            key={provId}
                            className="inline-flex items-center gap-1.5 text-[11px] text-[var(--gs-text)] cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              data-testid={`settings-activity-allow-${actId}-${provId}`}
                              checked={checked}
                              disabled={!canManage || rule.enabled === false}
                              onChange={(e) => {
                                const nextAllowed = e.target.checked
                                  ? Array.from(new Set([...allowedList, provId]))
                                  : allowedList.filter((id) => id !== provId);
                                updateRule(actId, (prev) => {
                                  const nextRule = { ...prev };
                                  if (nextAllowed.length > 0) {
                                    nextRule.allowedProviders = nextAllowed;
                                  } else {
                                    delete nextRule.allowedProviders;
                                  }
                                  return nextRule;
                                });
                              }}
                              className="gs-checkbox"
                            />
                            <span>{providerLabel(provId)}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </SettingsSection>
  );
}
