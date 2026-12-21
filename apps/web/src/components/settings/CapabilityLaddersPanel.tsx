import { useMemo, useState } from "react";
import {
  normalizeLegacyModelSelection,
  type CapabilityPoolKey,
  type EffectiveModelCatalogEntry,
  type NormalizedCapabilityPoolsConfig,
  type PoolCandidateTarget,
} from "@gamestudio/protocol";
import type {
  DiscoveredProviderInfo,
  DiscoveredProviderModel,
  ProviderCatalogSummary,
} from "../../lib/api";
import {
  CAPABILITY_LADDER_META,
  evaluateLadderTargetWarning,
  getCapabilityPoolKeysOrdered,
} from "../../lib/capability-dispatch-ui";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import {
  ModelEffortSelect,
  ModelSelect,
  SettingsSection,
  sanitizeCleanBaseModels,
} from "./SettingsControls";

export interface CapabilityLaddersPanelProps {
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  providerSummaries: ReadonlyArray<ProviderCatalogSummary>;
  catalogModels: ReadonlyArray<EffectiveModelCatalogEntry>;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  canManage: boolean;
  highlighted?: boolean;
  onChangePools: (next: NormalizedCapabilityPoolsConfig) => void;
}

const MAX_LADDER_ITEMS = 8;

function sanitizePoolsForPersist(
  draft: NormalizedCapabilityPoolsConfig,
): NormalizedCapabilityPoolsConfig {
  const out = {} as NormalizedCapabilityPoolsConfig;
  for (const key of getCapabilityPoolKeysOrdered()) {
    out[key] = (draft[key] ?? []).filter(
      (item) => item.providerId.trim() !== "" && item.modelId.trim() !== "",
    );
  }
  return out;
}

export function CapabilityLaddersPanel({
  providers,
  providerSummaries,
  catalogModels,
  capabilityPools,
  canManage,
  highlighted = false,
  onChangePools,
}: CapabilityLaddersPanelProps) {
  // Keep transient draft rows whose modelId has not yet been selected
  const [pendingDrafts, setPendingDrafts] = useState<
    Partial<Record<CapabilityPoolKey, PoolCandidateTarget[]>>
  >({});

  const knownProviderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of providers) ids.add(p.id);
    for (const key of getCapabilityPoolKeysOrdered()) {
      for (const item of capabilityPools[key] ?? []) {
        if (item.providerId) ids.add(item.providerId);
      }
    }
    if (ids.size === 0) {
      ids.add("opencode2");
      ids.add("antigravity");
    }
    return Array.from(ids);
  }, [providers, capabilityPools]);

  const getModelsForProvider = (
    providerId: string,
    poolKey: CapabilityPoolKey,
  ): DiscoveredProviderModel[] => {
    const prov = providers.find((p) => p.id === providerId);
    const raw = prov?.models ?? [];
    if (poolKey !== "image_generation:any") return raw;
    return raw.map((m) => {
      const catEntry = catalogModels.find(
        (c) => c.providerId === providerId && c.modelId === m.id,
      );
      if (catEntry?.effectiveImageGen === "cli_tool") {
        return {
          ...m,
          displayName: `${m.displayName || m.name} · CLI 生图工具`,
        };
      }
      if (catEntry?.effectiveImageGen === "native_model") {
        return {
          ...m,
          displayName: `${m.displayName || m.name} · 原生生图`,
        };
      }
      return m;
    });
  };

  const resolveRowMeta = (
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

  const shouldClearIncompatibleModel = (
    currentModelId: string,
    prevProviderId: string,
    nextProviderId: string,
  ) => {
    const clean = currentModelId.trim();
    if (!clean || prevProviderId === nextProviderId) return false;
    const prevModels = providers.find((p) => p.id === prevProviderId)?.models ?? [];
    const nextModels = providers.find((p) => p.id === nextProviderId)?.models ?? [];
    return (
      prevModels.some((m) => m.id === clean) &&
      !nextModels.some((m) => m.id === clean)
    );
  };

  const providerLabel = (id: string) => {
    const found = providers.find((p) => p.id === id);
    if (!found) return id;
    return found.available ? found.displayName : `${found.displayName} (未就绪)`;
  };

  const getRowsForLadder = (poolKey: CapabilityPoolKey): PoolCandidateTarget[] =>
    pendingDrafts[poolKey] ?? capabilityPools[poolKey] ?? [];

  const updateLadderRows = (
    poolKey: CapabilityPoolKey,
    nextRows: PoolCandidateTarget[],
    persist: boolean,
  ) => {
    if (persist) {
      setPendingDrafts((prev) => {
        const hasBlank = nextRows.some((r) => !r.modelId.trim());
        if (hasBlank) {
          return { ...prev, [poolKey]: nextRows };
        }
        const copy = { ...prev };
        delete copy[poolKey];
        return copy;
      });
      const nextPools = sanitizePoolsForPersist({
        ...capabilityPools,
        [poolKey]: nextRows,
      });
      onChangePools(nextPools);
    } else {
      setPendingDrafts((prev) => ({ ...prev, [poolKey]: nextRows }));
    }
  };

  const ladderKeys = getCapabilityPoolKeysOrdered();

  return (
    <SettingsSection
      id="settings-capability-ladders-section"
      testId="settings-capability-ladders-card"
      title="能力档位梯队"
      help={UI_HELP_COPY.capabilityLadders}
      highlighted={highlighted}
    >
      {ladderKeys.map((poolKey) => {
        const meta = CAPABILITY_LADDER_META[poolKey];
        const rows = getRowsForLadder(poolKey);
        const canAdd = canManage && rows.length < MAX_LADDER_ITEMS;

        return (
          <div
            key={poolKey}
            data-testid={`settings-ladder-${poolKey}`}
            className="px-3.5 py-3 sm:px-4 space-y-2 text-xs min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2 flex-wrap">
                <span className="font-medium text-[var(--gs-text-strong)]">
                  {meta.title}
                </span>
                <span className="text-[11px] gs-text-muted">{meta.description}</span>
              </div>
              {canManage && (
                <button
                  type="button"
                  data-testid={`settings-ladder-add-${poolKey}`}
                  disabled={!canAdd}
                  onClick={() => {
                    const defaultProv =
                      knownProviderIds.find(
                        (id) => providers.find((p) => p.id === id)?.available,
                      ) ??
                      knownProviderIds[0] ??
                      "antigravity";
                    updateLadderRows(
                      poolKey,
                      [...rows, { providerId: defaultProv, modelId: "" }],
                      false,
                    );
                  }}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium disabled:opacity-40"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>添加</span>
                </button>
              )}
            </div>

            {rows.length === 0 ? (
              <div className="rounded-lg bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px] gs-text-muted">
                {meta.emptyHint}
              </div>
            ) : (
              <div className="space-y-1.5">
                {rows.map((item, idx) => {
                  const rowMeta = resolveRowMeta(
                    item.providerId,
                    item.modelId,
                    item.effort,
                  );
                  const rowModels = getModelsForProvider(item.providerId, poolKey);
                  const warning = evaluateLadderTargetWarning(
                    poolKey,
                    {
                      providerId: item.providerId,
                      modelId: rowMeta.displayModelId,
                      effort: rowMeta.displayEffort || undefined,
                    },
                    catalogModels,
                    providerSummaries,
                  );
                  const isFirst = idx === 0;
                  const isLast = idx === rows.length - 1;

                  return (
                    <div
                      key={`${poolKey}-${idx}`}
                      data-testid={`settings-ladder-row-${poolKey}-${idx}`}
                      className="rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-2 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="gs-badge gs-badge-neutral min-w-[48px] text-center px-1.5 py-0.5 text-[10px] leading-none tabular-nums shrink-0">
                          {isFirst ? "#1 主力" : `#${idx + 1}`}
                        </span>

                        <div className="flex-1 min-w-[120px] sm:max-w-[170px]">
                          <StudioSelect
                            testId={`settings-ladder-provider-${poolKey}-${idx}`}
                            ariaLabel={`${meta.title} 顺位 ${idx + 1} CLI`}
                            value={item.providerId}
                            disabled={!canManage}
                            size="sm"
                            onChange={(nextProv) => {
                              const incompatible = shouldClearIncompatibleModel(
                                rowMeta.displayModelId,
                                item.providerId,
                                nextProv,
                              );
                              const nextModel = incompatible
                                ? ""
                                : rowMeta.displayModelId;
                              const nextEffort = incompatible
                                ? ""
                                : reconcileEffort(
                                    rowMeta.displayEffort,
                                    nextProv,
                                    nextModel,
                                  );
                              const nextRows = [...rows];
                              nextRows[idx] = nextEffort
                                ? {
                                    providerId: nextProv,
                                    modelId: nextModel,
                                    effort: nextEffort,
                                  }
                                : { providerId: nextProv, modelId: nextModel };
                              const shouldPersist =
                                nextModel.trim() !== "" || item.modelId.trim() !== "";
                              updateLadderRows(poolKey, nextRows, shouldPersist);
                            }}
                            options={knownProviderIds.map((id) => ({
                              value: id,
                              label: providerLabel(id),
                            }))}
                            className="w-full min-w-0"
                          />
                        </div>

                        <div className="flex-[1.6] min-w-[150px]">
                          <ModelSelect
                            testId={`settings-ladder-model-${poolKey}-${idx}`}
                            ariaLabel={`${meta.title} 顺位 ${idx + 1} 模型`}
                            value={rowMeta.displayModelId}
                            models={rowModels}
                            emptyLabel="选择模型"
                            disabled={!canManage}
                            size="sm"
                            onChange={(nextModel) => {
                              const nextEffort = reconcileEffort(
                                rowMeta.displayEffort,
                                item.providerId,
                                nextModel,
                              );
                              const nextRows = [...rows];
                              nextRows[idx] = nextEffort
                                ? {
                                    providerId: item.providerId,
                                    modelId: nextModel,
                                    effort: nextEffort,
                                  }
                                : { providerId: item.providerId, modelId: nextModel };
                              updateLadderRows(
                                poolKey,
                                nextRows,
                                nextModel.trim() !== "" || item.modelId.trim() !== "",
                              );
                            }}
                            className="w-full min-w-0"
                          />
                        </div>

                        <div className="w-[116px] shrink-0">
                          <ModelEffortSelect
                            testId={`settings-ladder-effort-${poolKey}-${idx}`}
                            ariaLabel={`${meta.title} 顺位 ${idx + 1} 推理强度`}
                            value={rowMeta.displayEffort}
                            supportedEfforts={rowMeta.supportedEfforts}
                            defaultEffort={rowMeta.defaultEffort}
                            isModelExplicitlyUnsupported={
                              rowMeta.isModelExplicitlyUnsupported
                            }
                            emptyLabel="默认"
                            unsupportedLabel="无强度"
                            disabled={!canManage}
                            size="sm"
                            onChange={(nextEffort) => {
                              const nextRows = [...rows];
                              nextRows[idx] = nextEffort
                                ? {
                                    providerId: item.providerId,
                                    modelId: rowMeta.displayModelId,
                                    effort: nextEffort,
                                  }
                                : {
                                    providerId: item.providerId,
                                    modelId: rowMeta.displayModelId,
                                  };
                              updateLadderRows(
                                poolKey,
                                nextRows,
                                rowMeta.displayModelId.trim() !== "",
                              );
                            }}
                            className="w-full min-w-0"
                          />
                        </div>

                        {canManage && (
                          <div className="flex items-center gap-1 sm:gap-0.5 shrink-0 ml-auto">
                            <button
                              type="button"
                              data-testid={`settings-ladder-up-${poolKey}-${idx}`}
                              aria-label={`上移 ${meta.title} 顺位 ${idx + 1}`}
                              disabled={isFirst}
                              onClick={() => {
                                if (isFirst) return;
                                const nextRows = [...rows];
                                [nextRows[idx - 1], nextRows[idx]] = [
                                  nextRows[idx]!,
                                  nextRows[idx - 1]!,
                                ];
                                const hasSaved =
                                  nextRows[idx - 1]!.modelId.trim() !== "" ||
                                  nextRows[idx]!.modelId.trim() !== "";
                                updateLadderRows(poolKey, nextRows, hasSaved);
                              }}
                              className="gs-icon-btn inline-flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-30"
                            >
                              <StudioIcon name="arrow-up" size="xs" />
                            </button>
                            <button
                              type="button"
                              data-testid={`settings-ladder-down-${poolKey}-${idx}`}
                              aria-label={`下移 ${meta.title} 顺位 ${idx + 1}`}
                              disabled={isLast}
                              onClick={() => {
                                if (isLast) return;
                                const nextRows = [...rows];
                                [nextRows[idx], nextRows[idx + 1]] = [
                                  nextRows[idx + 1]!,
                                  nextRows[idx]!,
                                ];
                                const hasSaved =
                                  nextRows[idx]!.modelId.trim() !== "" ||
                                  nextRows[idx + 1]!.modelId.trim() !== "";
                                updateLadderRows(poolKey, nextRows, hasSaved);
                              }}
                              className="gs-icon-btn inline-flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-30"
                            >
                              <StudioIcon name="arrow-down" size="xs" />
                            </button>
                            <button
                              type="button"
                              data-testid={`settings-ladder-remove-${poolKey}-${idx}`}
                              aria-label={`移除 ${meta.title} 顺位 ${idx + 1}`}
                              onClick={() => {
                                const removed = rows[idx]!;
                                const nextRows = rows.filter((_, j) => j !== idx);
                                updateLadderRows(
                                  poolKey,
                                  nextRows,
                                  removed.modelId.trim() !== "",
                                );
                              }}
                              className="gs-icon-btn inline-flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text)]"
                            >
                              <StudioIcon name="close" size="xs" />
                            </button>
                          </div>
                        )}
                      </div>

                      {warning && (
                        <div className="flex items-center gap-1.5">
                          <span
                            data-testid={`settings-ladder-warn-${poolKey}-${idx}`}
                            className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] leading-none"
                          >
                            {warning}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </SettingsSection>
  );
}
