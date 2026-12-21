import { useMemo, useState } from "react";
import {
  buildModelCatalogKey,
  type BuiltinModelCapability,
  type EffectiveModelCatalogEntry,
  type ModelCapabilityId,
  type ModelCatalogOverride,
  type ModelCatalogOverrides,
  type ModelTier,
} from "@gamestudio/protocol";
import type { ProviderCatalogSummary } from "../../lib/api";
import {
  MODEL_CAPABILITY_LABELS,
  MODEL_CATALOG_FILTER_CAPABILITIES,
  MODEL_TIER_LABELS,
  PROVIDER_CAPABILITY_LABELS,
  getBuiltinCapabilitiesOrdered,
  getModelCapabilityShortLabel,
} from "../../lib/capability-dispatch-ui";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import {
  SettingsSection,
  SettingsSwitch,
  sanitizeCleanBaseModels,
} from "./SettingsControls";

export interface ModelCatalogPanelProps {
  providers: ReadonlyArray<ProviderCatalogSummary>;
  resolvedPaths?: Readonly<Record<string, string | null | undefined>>;
  models: ReadonlyArray<EffectiveModelCatalogEntry>;
  overrides: ModelCatalogOverrides;
  canManage: boolean;
  refreshing: boolean;
  highlighted?: boolean;
  onRefresh: () => void;
  onPatchOverride: (key: string, next: ModelCatalogOverride) => Promise<void> | void;
  onResetOverride: (key: string) => Promise<void> | void;
}

const TIER_OPTIONS: ReadonlyArray<{ value: ModelTier; label: string }> = [
  { value: "high", label: MODEL_TIER_LABELS.high },
  { value: "medium", label: MODEL_TIER_LABELS.medium },
  { value: "low", label: MODEL_TIER_LABELS.low },
  { value: "free", label: MODEL_TIER_LABELS.free },
];

export function ModelCatalogPanel({
  providers,
  resolvedPaths,
  models,
  overrides,
  canManage,
  refreshing,
  highlighted = false,
  onRefresh,
  onPatchOverride,
  onResetOverride,
}: ModelCatalogPanelProps) {
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const [searchByProvider, setSearchByProvider] = useState<Record<string, string>>({});
  const [capFilterByProvider, setCapFilterByProvider] = useState<
    Record<string, BuiltinModelCapability | "all">
  >({});
  const [editingModelKeys, setEditingModelKeys] = useState<Record<string, boolean>>({});
  const [busyModelKey, setBusyModelKey] = useState<string | null>(null);

  const modelsByProvider = useMemo(() => {
    const map = new Map<string, EffectiveModelCatalogEntry[]>();
    for (const entry of models) {
      const list = map.get(entry.providerId) ?? [];
      list.push(entry);
      map.set(entry.providerId, list);
    }
    // Deduplicate cartesian effort variants while preserving catalog order
    for (const [provId, list] of map.entries()) {
      const cleanIds = new Set(
        sanitizeCleanBaseModels(
          list.map((m) => ({
            id: m.modelId,
            name: m.displayName || m.modelId,
            displayName: m.displayName,
            group: m.group,
            defaultEffort: m.defaultEffort,
            supportedEfforts: m.supportedEfforts,
          })),
        ).map((m) => m.id),
      );
      map.set(
        provId,
        list.filter((m) => cleanIds.has(m.modelId)),
      );
    }
    return map;
  }, [models]);

  const builtinCaps = getBuiltinCapabilitiesOrdered();

  const handleToggleEnabled = async (entry: EffectiveModelCatalogEntry, nextEnabled: boolean) => {
    const key = buildModelCatalogKey(entry.providerId, entry.modelId);
    const existing = overrides[key] ?? {};
    const nextOverride: ModelCatalogOverride = {
      ...existing,
      enabled: nextEnabled,
    };
    setBusyModelKey(key);
    try {
      await onPatchOverride(key, nextOverride);
    } finally {
      setBusyModelKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleToggleCapability = async (
    entry: EffectiveModelCatalogEntry,
    cap: BuiltinModelCapability,
    checked: boolean,
  ) => {
    const key = buildModelCatalogKey(entry.providerId, entry.modelId);
    const existing = overrides[key] ?? {};
    const baseCaps = new Set<ModelCapabilityId>(entry.capabilities);
    if (checked) {
      baseCaps.add(cap);
    } else {
      baseCaps.delete(cap);
    }
    const nextOverride: ModelCatalogOverride = {
      ...existing,
      capabilities: Array.from(baseCaps),
    };
    setBusyModelKey(key);
    try {
      await onPatchOverride(key, nextOverride);
    } finally {
      setBusyModelKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleChangeTier = async (
    entry: EffectiveModelCatalogEntry,
    nextTier: ModelTier,
  ) => {
    const key = buildModelCatalogKey(entry.providerId, entry.modelId);
    const existing = overrides[key] ?? {};
    const nextOverride: ModelCatalogOverride = {
      ...existing,
      defaultTier: nextTier,
    };
    setBusyModelKey(key);
    try {
      await onPatchOverride(key, nextOverride);
    } finally {
      setBusyModelKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleReset = async (entry: EffectiveModelCatalogEntry) => {
    const key = buildModelCatalogKey(entry.providerId, entry.modelId);
    setBusyModelKey(key);
    try {
      await onResetOverride(key);
    } finally {
      setBusyModelKey((cur) => (cur === key ? null : cur));
    }
  };

  return (
    <SettingsSection
      id="settings-cli-providers-section"
      testId="settings-cli-providers-card"
      title="CLI 与模型能力目录"
      help={UI_HELP_COPY.modelCatalog}
      highlighted={highlighted}
      right={
        <button
          type="button"
          data-testid="settings-refresh-runtime-button"
          disabled={refreshing}
          onClick={onRefresh}
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-50"
        >
          {refreshing ? (
            <StudioIcon name="loader" size="xs" spin />
          ) : (
            <StudioIcon name="refresh" size="xs" />
          )}
          <span>刷新探测</span>
        </button>
      }
    >
      {providers.length === 0 ? (
        <div className="px-4 py-3 text-xs gs-text-muted">
          未检测到已配置的订阅 CLI，请确认本机已安装执行器后点击「刷新探测」。
        </div>
      ) : (
        providers.map((prov) => {
          const provModels = modelsByProvider.get(prov.id) ?? [];
          const expanded = Boolean(expandedProviders[prov.id]);
          const searchTerm = (searchByProvider[prov.id] ?? "").trim().toLowerCase();
          const capFilter = capFilterByProvider[prov.id] ?? "all";
          const filteredModels = provModels.filter((m) => {
            if (capFilter !== "all") {
              const hasCap =
                capFilter === "image_generation"
                  ? m.effectiveImageGen !== "none"
                  : capFilter === "vision"
                    ? m.capabilities.includes("vision")
                    : m.capabilities.includes(capFilter);
              if (!hasCap) return false;
            }
            if (!searchTerm) return true;
            const hay = `${m.modelId} ${m.displayName} ${m.group ?? ""}`.toLowerCase();
            return hay.includes(searchTerm);
          });
          const overrideCount = provModels.filter((m) =>
            Boolean(overrides[buildModelCatalogKey(m.providerId, m.modelId)]),
          ).length;

          return (
            <div
              key={prov.id}
              data-testid={`acp-provider-${prov.id}`}
              className="text-xs min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  {prov.available ? (
                    <StudioIcon name="check" size="xs" tone="muted" className="shrink-0" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full shrink-0 gs-dot gs-dot-warning" />
                  )}
                  <span className="font-medium text-[var(--gs-text-strong)] truncate">
                    {prov.displayName}
                  </span>
                  {prov.version && (
                    <span className="font-mono text-[11px] gs-text-muted shrink-0">
                      v{prov.version}
                    </span>
                  )}
                  {!prov.available && (
                    <span
                      title={prov.error ?? undefined}
                      className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] leading-none shrink-0"
                    >
                      未就绪
                    </span>
                  )}
                  {prov.available && (
                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                      {prov.capabilities.map((capId) => (
                        <span
                          key={capId}
                          data-testid={`acp-provider-cap-${prov.id}-${capId}`}
                          title={
                            capId === "native_image_gen" &&
                            prov.imageGenSources &&
                            prov.imageGenSources.length > 0
                              ? prov.imageGenSources
                                  .filter((s) => s.available)
                                  .map((s) => s.label)
                                  .join("、") || undefined
                              : undefined
                          }
                          className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] leading-none"
                        >
                          {PROVIDER_CAPABILITY_LABELS[capId] ?? capId}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {overrideCount > 0 && (
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] leading-none tabular-nums">
                      已覆写 {overrideCount}
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid={`catalog-provider-toggle-${prov.id}`}
                    aria-expanded={expanded}
                    title={
                      prov.available
                        ? (resolvedPaths?.[prov.id] ?? undefined)
                        : (prov.error ?? undefined)
                    }
                    onClick={() =>
                      setExpandedProviders((prev) => ({
                        ...prev,
                        [prov.id]: !prev[prov.id],
                      }))
                    }
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium tabular-nums"
                  >
                    <span>
                      {prov.available ? `${provModels.length} 个模型` : "查看详情"}
                    </span>
                    <StudioIcon
                      name={expanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                    />
                  </button>
                </div>
              </div>

              {expanded && (
                <div
                  data-testid={`catalog-provider-models-${prov.id}`}
                  className="border-t border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3.5 py-3 sm:px-4 space-y-2.5"
                >
                  {provModels.length === 0 ? (
                    <div className="text-[11px] gs-text-muted">
                      {prov.available
                        ? "该 CLI 暂未返回可选模型清单，仍可使用默认模型调度。"
                        : prov.error || "CLI 当前未就绪，请检查本机安装与登录状态。"}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <div className="relative min-w-0 w-full sm:min-w-[160px] sm:flex-1 sm:max-w-[260px]">
                          <StudioIcon
                            name="search"
                            size="xs"
                            tone="muted"
                            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2"
                          />
                          <input
                            type="text"
                            data-testid={`catalog-model-search-${prov.id}`}
                            aria-label={`搜索 ${prov.displayName} 模型`}
                            placeholder="搜索模型名称或分组…"
                            value={searchByProvider[prov.id] ?? ""}
                            onChange={(e) =>
                              setSearchByProvider((prev) => ({
                                ...prev,
                                [prov.id]: e.target.value,
                              }))
                            }
                            className="gs-input h-8 sm:h-7 w-full rounded-lg border pl-6 pr-2 text-base sm:text-[11.5px]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            data-testid={`catalog-filter-${prov.id}-all`}
                            aria-pressed={capFilter === "all"}
                            onClick={() =>
                              setCapFilterByProvider((prev) => ({
                                ...prev,
                                [prov.id]: "all",
                              }))
                            }
                            className={`gs-btn-ghost rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                              capFilter === "all"
                                ? "bg-[var(--gs-surface)] text-[var(--gs-text-strong)]"
                                : "gs-text-muted"
                            }`}
                          >
                            全部
                          </button>
                          {MODEL_CATALOG_FILTER_CAPABILITIES.map((cap) => (
                            <button
                              key={cap}
                              type="button"
                              data-testid={`catalog-filter-${prov.id}-${cap}`}
                              aria-pressed={capFilter === cap}
                              onClick={() =>
                                setCapFilterByProvider((prev) => ({
                                  ...prev,
                                  [prov.id]: cap,
                                }))
                              }
                              className={`gs-btn-ghost rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                                capFilter === cap
                                  ? "bg-[var(--gs-surface)] text-[var(--gs-text-strong)]"
                                  : "gs-text-muted"
                              }`}
                            >
                              {getModelCapabilityShortLabel(cap)}
                            </button>
                          ))}
                        </div>
                      </div>

                      {filteredModels.length === 0 ? (
                        <div className="py-2 text-[11px] gs-text-muted">
                          当前筛选条件下无匹配模型
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--gs-hairline)] rounded-lg bg-[var(--gs-surface)] overflow-hidden">
                          {filteredModels.map((entry) => {
                            const key = buildModelCatalogKey(entry.providerId, entry.modelId);
                            const overrideObj = overrides[key] ?? null;
                            const isManual =
                              Boolean(overrideObj) ||
                              entry.capabilitySource === "manual" ||
                              entry.tierSource === "manual";
                            const isEditing = Boolean(editingModelKeys[key]);
                            const isBusy = busyModelKey === key;
                            const tierLabel = MODEL_TIER_LABELS[entry.defaultTier];
                            const effortMeta =
                              entry.supportedEfforts.length > 0
                                ? `${entry.supportedEfforts.length} 级强度`
                                : "无强度";
                            const showModelIdSub =
                              entry.displayName.trim().toLowerCase() !==
                              entry.modelId.trim().toLowerCase();

                            return (
                              <div
                                key={key}
                                data-testid={`catalog-model-row-${entry.providerId}-${entry.modelId}`}
                                className="px-3 py-2 space-y-2 min-w-0"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                      <span
                                        className={`font-medium truncate ${
                                          entry.enabled
                                            ? "text-[var(--gs-text-strong)]"
                                            : "gs-text-muted line-through"
                                        }`}
                                      >
                                        {entry.displayName}
                                      </span>
                                      <span
                                        className={`gs-badge px-1.5 py-0 text-[10px] leading-4 shrink-0 ${
                                          entry.defaultTier === "free"
                                            ? "gs-badge-warning"
                                            : "gs-badge-neutral"
                                        }`}
                                      >
                                        {tierLabel}
                                      </span>
                                      {!entry.enabled && (
                                        <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[10px] leading-4 shrink-0">
                                          已禁用
                                        </span>
                                      )}
                                      <span
                                        data-testid={`catalog-model-source-${entry.providerId}-${entry.modelId}`}
                                        className="text-[10px] gs-text-muted shrink-0"
                                      >
                                        {isManual ? "手动覆写" : "自动识别"}
                                      </span>
                                      <span className="text-[10px] gs-text-muted shrink-0">
                                        · {effortMeta}
                                      </span>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1">
                                      {entry.capabilities.map((cap) => (
                                        <span
                                          key={cap}
                                          className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] leading-4"
                                        >
                                          {getModelCapabilityShortLabel(cap)}
                                        </span>
                                      ))}
                                      {entry.effectiveImageGen === "cli_tool" &&
                                        !entry.capabilities.includes("image_generation") && (
                                          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] leading-4">
                                            CLI 生图
                                          </span>
                                        )}
                                      {entry.capabilities.includes("vision") &&
                                        entry.effectiveVision === "none" && (
                                          <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[10px] leading-4">
                                            CLI 不支持传图
                                          </span>
                                        )}
                                      {showModelIdSub && (
                                        <span className="font-mono text-[10px] gs-text-muted truncate max-w-full sm:max-w-[260px]">
                                          {entry.modelId}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <SettingsSwitch
                                      testId={`catalog-model-enabled-${entry.providerId}-${entry.modelId}`}
                                      ariaLabel={`启用 ${entry.displayName}`}
                                      checked={entry.enabled}
                                      disabled={!canManage || isBusy}
                                      onChange={(checked) =>
                                        void handleToggleEnabled(entry, checked)
                                      }
                                    />
                                    <button
                                      type="button"
                                      data-testid={`catalog-model-edit-${entry.providerId}-${entry.modelId}`}
                                      aria-expanded={isEditing}
                                      disabled={!canManage}
                                      onClick={() =>
                                        setEditingModelKeys((prev) => ({
                                          ...prev,
                                          [key]: !prev[key],
                                        }))
                                      }
                                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium disabled:opacity-45"
                                    >
                                      <StudioIcon name="edit" size="xs" />
                                      <span>{isEditing ? "收起" : "编辑"}</span>
                                    </button>
                                  </div>
                                </div>

                                {isEditing && (
                                  <div
                                    data-testid={`catalog-model-editor-${entry.providerId}-${entry.modelId}`}
                                    className="rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 space-y-2.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <span className="text-[11px] font-medium text-[var(--gs-text)]">
                                          模型档位
                                        </span>
                                        <StudioSelect
                                          testId={`catalog-model-tier-${entry.providerId}-${entry.modelId}`}
                                          ariaLabel={`${entry.displayName} 模型档位`}
                                          value={entry.defaultTier}
                                          disabled={!canManage || isBusy}
                                          size="sm"
                                          onChange={(val) =>
                                            void handleChangeTier(entry, val as ModelTier)
                                          }
                                          options={TIER_OPTIONS.map((t) => ({
                                            value: t.value,
                                            label: t.label,
                                          }))}
                                          className="w-24"
                                        />
                                      </div>

                                      <button
                                        type="button"
                                        data-testid={`catalog-model-reset-${entry.providerId}-${entry.modelId}`}
                                        disabled={!canManage || isBusy || !overrideObj}
                                        onClick={() => void handleReset(entry)}
                                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium disabled:opacity-40"
                                      >
                                        <StudioIcon name="retry" size="xs" />
                                        <span>恢复自动识别</span>
                                      </button>
                                    </div>

                                    <div className="space-y-1.5">
                                      <div className="text-[10.5px] gs-text-muted">
                                        能力标签（修改后立即自动保存）
                                      </div>
                                      <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                                        {builtinCaps.map((cap) => {
                                          const checked = entry.capabilities.includes(cap);
                                          return (
                                            <label
                                              key={cap}
                                              className="inline-flex items-center gap-1.5 text-[11px] text-[var(--gs-text)] cursor-pointer select-none"
                                            >
                                              <input
                                                type="checkbox"
                                                data-testid={`catalog-model-cap-${entry.providerId}-${entry.modelId}-${cap}`}
                                                checked={checked}
                                                disabled={!canManage || isBusy}
                                                onChange={(e) =>
                                                  void handleToggleCapability(
                                                    entry,
                                                    cap,
                                                    e.target.checked,
                                                  )
                                                }
                                                className="gs-checkbox"
                                              />
                                              <span>{MODEL_CAPABILITY_LABELS[cap]}</span>
                                            </label>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </SettingsSection>
  );
}
