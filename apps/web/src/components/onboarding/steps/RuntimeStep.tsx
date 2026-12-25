import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildDefaultMatrixEntry,
  type DispatchBias,
  type ModelCapabilityId,
  type ModelPoolConfig,
  type ModelPoolEntry,
} from "@gamestudio/protocol";
import {
  api,
  type DiscoveredCatalogModelEntry,
  type DiscoveredProviderInfo,
  type EffectiveModelCatalogResponse,
} from "../../../lib/api";
import { formatProviderShortLabel } from "../../../lib/capability-dispatch-ui";
import {
  DISPATCH_BIAS_OPTIONS,
  MATRIX_CORE_COLUMN_DEFS,
  buildMatrixRowFromCatalogModel,
  formatDifficultyShort,
  makePoolRowKey,
  pickRecommendedStarterModels,
} from "../../../lib/model-pool-ui";
import { useStudio } from "../../../lib/store";
import { StudioIcon, type StudioIconName } from "../../icons";
import { StudioSelect } from "../../ui/StudioSelect";
import type { OnboardingStepProps } from "../types";

function getProviderIcon(providerId: string): StudioIconName {
  const lower = providerId.toLowerCase();
  if (lower.includes("opencode")) return "provider-opencode";
  if (lower.includes("antigravity") || lower === "agy") return "provider-antigravity";
  if (lower.includes("claude")) return "provider-claude";
  if (lower.includes("codex")) return "provider-codex";
  return "cpu";
}

export function RuntimeStep({
  summary,
  onPatchSummary,
  onRegisterBeforeNext,
}: OnboardingStepProps) {
  const { studioSettings, setStudioSettingsSnapshot, can } = useStudio();
  const canManage = can("governance_manage");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [providers, setProviders] = useState<DiscoveredProviderInfo[]>([]);
  const [catalog, setCatalog] = useState<EffectiveModelCatalogResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [stepPhase, setStepPhase] = useState<"select" | "preview">("select");

  const [selectedEntries, setSelectedEntries] = useState<ModelPoolEntry[]>(
    () => studioSettings?.modelPool?.entries ?? [],
  );
  const [dispatchBias, setDispatchBias] = useState<DispatchBias>(
    () =>
      (summary.dispatchPreset === "quality" || summary.dispatchPreset === "economy"
        ? summary.dispatchPreset
        : studioSettings?.modelPool?.dispatchBias) ?? "balanced",
  );
  const [preferredProviderId, setPreferredProviderId] = useState(
    () => summary.selectedProviderId ?? studioSettings?.dispatcherAgent ?? "",
  );
  const initializedSelectionRef = useRef(false);

  const loadRuntime = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);
      try {
        const [provRes, catRes] = await Promise.allSettled([
          typeof api.getRuntimeProviders === "function"
            ? api.getRuntimeProviders(forceRefresh, { includeUnselected: true })
            : Promise.resolve({ driverName: "acp", providers: [] }),
          typeof api.getModelCatalog === "function"
            ? api.getModelCatalog(forceRefresh, { includeUnselected: true })
            : Promise.resolve(null),
        ]);

        const nextProviders =
          provRes.status === "fulfilled" && Array.isArray(provRes.value?.providers)
            ? provRes.value.providers
            : [];
        const nextCatalog =
          catRes.status === "fulfilled" && catRes.value ? catRes.value : null;

        setProviders(nextProviders);
        setCatalog(nextCatalog);

        if (provRes.status === "rejected") {
          setLoadError("暂无法获取本机 CLI 环境状态，可点击「重新检测」或稍后在设置中配置。");
        }

        const available = nextProviders.filter((p) => p.available);
        if (!initializedSelectionRef.current) {
          initializedSelectionRef.current = true;
          const preferredId =
            summary.selectedProviderId || studioSettings?.dispatcherAgent || "";
          const matchedPreferred = available.find((p) => p.id === preferredId);
          const recommended = matchedPreferred ?? available[0] ?? null;
          if (recommended) {
            setPreferredProviderId(recommended.id);
          }
          if (
            selectedEntries.length === 0 &&
            nextCatalog?.modelPool?.entries &&
            nextCatalog.modelPool.entries.length > 0
          ) {
            setSelectedEntries(nextCatalog.modelPool.entries);
          }
        }
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : "检测本机 AI 环境失败",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      studioSettings?.dispatcherAgent,
      summary.selectedProviderId,
    ],
  );

  useEffect(() => {
    void loadRuntime(false);
  }, [loadRuntime]);

  const availableProviders = useMemo(
    () => providers.filter((p) => p.available),
    [providers],
  );

  const discoveredList = useMemo<DiscoveredCatalogModelEntry[]>(() => {
    if (catalog?.discoveredModels && catalog.discoveredModels.length > 0) {
      return catalog.discoveredModels;
    }
    const out: DiscoveredCatalogModelEntry[] = [];
    for (const prov of availableProviders) {
      for (const m of prov.models ?? []) {
        const draft = buildDefaultMatrixEntry({
          providerId: prov.id,
          model: m,
          cliCapabilities: prov.capabilities ?? [],
        });
        out.push({
          providerId: prov.id,
          modelId: m.id,
          displayName: m.displayName || m.name || m.id,
          group: m.group ?? null,
          poolId: "default",
          defaultEffort: m.defaultEffort ?? null,
          supportedEfforts: m.supportedEfforts ?? [],
          contextWindowK: m.contextWindowK ?? null,
          capabilities: Object.keys(draft.cells) as ModelCapabilityId[],
          capabilitySource: "builtin",
          defaultTier: "medium",
          capabilityTiers: {},
          tierSource: "builtin",
          effectiveVision: "none",
          effectiveImageGen: "none",
          effectiveVideoGen: "none",
          enabled: true,
          inPool: false,
          authStatus: m.authStatus ?? "unknown",
          isFreeTier: Boolean(draft.isFreeTierHint),
          isNew: false,
          defaultCells: draft.cells,
        });
      }
    }
    return out;
  }, [catalog?.discoveredModels, availableProviders]);

  const filteredDiscovered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return discoveredList;
    return discoveredList.filter((m) =>
      `${m.providerId} ${m.modelId} ${m.displayName}`.toLowerCase().includes(q),
    );
  }, [discoveredList, searchQuery]);

  const selectedKeySet = useMemo(
    () => new Set(selectedEntries.map((e) => makePoolRowKey(e.providerId, e.modelId))),
    [selectedEntries],
  );

  const totalModelCount = discoveredList.length;

  const toggleModel = (model: DiscoveredCatalogModelEntry) => {
    const key = makePoolRowKey(model.providerId, model.modelId);
    if (selectedKeySet.has(key)) {
      setSelectedEntries((prev) =>
        prev.filter((e) => makePoolRowKey(e.providerId, e.modelId) !== key),
      );
      return;
    }
    const cliCaps =
      providers.find((p) => p.id === model.providerId)?.capabilities ?? [];
    const entry = buildMatrixRowFromCatalogModel(model, cliCaps);
    setSelectedEntries((prev) => [...prev, entry].slice(0, 64));
  };

  const handleQuickSelectRecommended = () => {
    const starters = pickRecommendedStarterModels(discoveredList, providers);
    if (starters.length > 0) {
      setSelectedEntries(starters);
      setStepPhase("preview");
    }
  };

  useEffect(() => {
    onRegisterBeforeNext(async () => {
      const topEntry = selectedEntries[0] ?? null;
      const effectiveProvId = topEntry?.providerId || preferredProviderId || undefined;
      const effectiveModelId = topEntry?.modelId || "";
      onPatchSummary({
        selectedProviderId: effectiveProvId,
        selectedModelId: effectiveModelId,
        dispatchPreset: dispatchBias,
      });
      if (
        !canManage ||
        availableProviders.length === 0 ||
        typeof api.updateStudioSettings !== "function"
      ) {
        return true;
      }
      if (selectedEntries.length === 0) {
        return true;
      }
      const nextPool: ModelPoolConfig = {
        entries: selectedEntries,
        preferredFamilies: selectedEntries.some((e) => /gemini/i.test(e.modelId))
          ? ["gemini"]
          : [],
        customTags: studioSettings?.modelPool?.customTags ?? [],
        dispatchBias,
        pinnedCoordinator: null,
        newModelPolicy: "catalog_only",
      };
      try {
        const res = await api.updateStudioSettings({
          dispatchSchemaVersion: 3,
          modelPool: nextPool,
        });
        if (res?.settings) {
          setStudioSettingsSnapshot(res.settings);
        }
        return true;
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : "保存模型矩阵设置失败",
        );
        return false;
      }
    });
    return () => onRegisterBeforeNext(null);
  }, [
    availableProviders.length,
    canManage,
    dispatchBias,
    onPatchSummary,
    onRegisterBeforeNext,
    preferredProviderId,
    selectedEntries,
    setStudioSettingsSnapshot,
    studioSettings?.modelPool?.customTags,
  ]);

  return (
    <div data-testid="onboarding-step-runtime" className="space-y-4 text-xs">
      {/* 检测状态栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--gs-surface-subtle)] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          {loading || refreshing ? (
            <StudioIcon name="loader" size="sm" tone="muted" spin />
          ) : availableProviders.length > 0 ? (
            <StudioIcon name="check-circle" size="sm" tone="success" />
          ) : (
            <StudioIcon name="alert-triangle" size="sm" tone="warning" />
          )}
          <span
            data-testid="onboarding-runtime-summary"
            className="font-medium text-[var(--gs-text)]"
          >
            {loading
              ? "正在检测本机 ACP CLI 与模型目录…"
              : availableProviders.length > 0
                ? `已检测到 ${availableProviders.length} 个可用 CLI · ${totalModelCount} 个可用模型`
                : "暂未检测到可用的本地 ACP CLI"}
          </span>
        </div>

        <button
          type="button"
          data-testid="onboarding-refresh-runtime-button"
          disabled={loading || refreshing}
          onClick={() => void loadRuntime(true)}
          className="gs-matrix-btn-quiet !h-7 !px-2.5 !text-[11px]"
        >
          <StudioIcon name="refresh" size="xs" spin={refreshing} />
          <span>重新检测</span>
        </button>
      </div>

      {loadError && (
        <div className="gs-callout gs-callout-warning rounded-xl px-3.5 py-2.5 text-[11px]">
          {loadError}
        </div>
      )}

      {/* Provider 状态卡片 */}
      {!loading && providers.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {providers.map((prov) => {
            const isSelected = prov.id === preferredProviderId;
            const provModelCount = prov.models?.length ?? 0;
            const isInstalledNeedsAuth =
              !prov.available &&
              (Boolean(prov.resolvedPath) ||
                /login|auth|登录|未授权|unauthorized/i.test(prov.error ?? ""));
            const statusLabel = prov.available
              ? "已就绪"
              : isInstalledNeedsAuth
                ? "已安装 · 未登录"
                : "未安装";
            const statusBadgeClass = prov.available
              ? "gs-badge-success"
              : isInstalledNeedsAuth
                ? "gs-badge-warning"
                : "gs-badge-neutral";
            return (
              <button
                key={prov.id}
                type="button"
                data-testid={`onboarding-provider-card-${prov.id}`}
                data-selected={isSelected ? "true" : "false"}
                disabled={!prov.available}
                onClick={() => {
                  setPreferredProviderId(prov.id);
                  const provDefault = prov.models?.find(
                    (m) => m.id === prov.defaultModelId,
                  );
                  if (provDefault && selectedEntries.length === 0) {
                    const matched = discoveredList.find(
                      (d) => d.providerId === prov.id && d.modelId === provDefault.id,
                    );
                    if (matched) toggleModel(matched);
                  }
                }}
                className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-left transition min-w-0 ${
                  !prov.available
                    ? "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] opacity-70 cursor-not-allowed"
                    : isSelected
                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface-subtle)]"
                      : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:border-[var(--gs-border-strong)]"
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface)] text-[var(--gs-text)]">
                    <StudioIcon name={getProviderIcon(prov.id)} size="md" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[var(--gs-text)] truncate">
                        {prov.displayName}
                      </span>
                      {prov.version && (
                        <span className="font-mono text-[10.5px] gs-text-muted">
                          v{prov.version}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] gs-text-muted truncate">
                      {prov.available
                        ? `${provModelCount} 个模型可用`
                        : prov.error || "未在当前系统 PATH 检测到"}
                    </div>
                  </div>
                </div>

                <span
                  data-testid={`onboarding-provider-status-${prov.id}`}
                  className={`gs-badge shrink-0 px-1.5 py-0.5 text-[10px] ${statusBadgeClass}`}
                >
                  {statusLabel}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* 无可用 CLI 时的静态安装指引 */}
      {!loading && availableProviders.length === 0 && (
        <div
          data-testid="onboarding-runtime-install-guide"
          className="rounded-xl bg-[var(--gs-surface-subtle)] p-4 space-y-2.5"
        >
          <div className="font-semibold text-[var(--gs-text)]">
            如何接入本地 AI CLI（不会自动安装或执行外部命令）
          </div>
          <ul className="space-y-1.5 text-[11px] gs-text-secondary leading-relaxed list-disc pl-4">
            <li>OpenCode CLI：安装后完成登录，确保终端可执行 <code className="font-mono">opencode</code>。</li>
            <li>Antigravity CLI：安装并登录后确保终端可执行 <code className="font-mono">agy</code>。</li>
            <li>Claude Code / Codex CLI：安装并完成账号授权后，点击上方「重新检测」即可自动识别。</li>
          </ul>
          <p className="text-[11px] gs-text-muted">
            现在也可以先跳过此步，进入工作台后再前往「设置 → CLI 与模型」配置。
          </p>
        </div>
      )}

      {/* 两步式模型池选择 → 能力矩阵预览 */}
      {!loading && availableProviders.length > 0 && discoveredList.length > 0 && (
        <div className="gs-empty-matrix-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-4 py-2.5 bg-[color-mix(in_srgb,var(--gs-surface-subtle)_52%,var(--gs-surface))]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStepPhase("select")}
                className="gs-empty-matrix-step"
                data-active={stepPhase === "select" ? "true" : "false"}
              >
                <span className="gs-empty-matrix-step-num">1</span>
                <span>选模型（已选 {selectedEntries.length}）</span>
              </button>
              <StudioIcon name="chevron-right" size="xs" tone="muted" />
              <button
                type="button"
                disabled={selectedEntries.length === 0}
                onClick={() => setStepPhase("preview")}
                className="gs-empty-matrix-step disabled:opacity-50"
                data-active={stepPhase === "preview" ? "true" : "false"}
              >
                <span className="gs-empty-matrix-step-num">2</span>
                <span>预览能力矩阵</span>
              </button>
            </div>
            {canManage && stepPhase === "select" && (
              <button
                type="button"
                data-testid="onboarding-quick-select-recommended"
                onClick={handleQuickSelectRecommended}
                className="gs-matrix-btn-quiet !h-[26px] !px-2.5 !text-[11px]"
              >
                <StudioIcon name="sparkles" size="xs" />
                <span>一键选推荐模型</span>
              </button>
            )}
          </div>

          {stepPhase === "select" ? (
            <div className="p-3.5 space-y-2.5">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选模型（未勾选的模型将在全站隐藏）…"
                className="gs-input h-8 w-full rounded-lg px-2.5 text-base sm:text-[12px]"
              />
              <div className="max-h-48 overflow-y-auto gs-scroll-pane grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredDiscovered.map((m) => {
                  const key = makePoolRowKey(m.providerId, m.modelId);
                  const checked = selectedKeySet.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      disabled={!canManage}
                      data-testid={`onboarding-model-row-${m.providerId}::${m.modelId}`}
                      data-selected={checked ? "true" : "false"}
                      onClick={() => toggleModel(m)}
                      className="gs-picker-row !min-h-[42px]"
                    >
                      <span className="gs-picker-check" aria-hidden="true">
                        {checked && <StudioIcon name="check" size="xs" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--gs-text-strong)]">
                          {m.displayName || m.modelId}
                        </div>
                        <div className="truncate text-[10.5px] text-[var(--gs-text-muted)]">
                          {formatProviderShortLabel(m.providerId, providers)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="p-3.5 space-y-3">
              <div className="overflow-x-auto">
                <table className="gs-matrix-table">
                  <thead>
                    <tr>
                      <th className="gs-matrix-th gs-matrix-th-model !min-w-[140px]">已选模型</th>
                      {MATRIX_CORE_COLUMN_DEFS.map((col) => (
                        <th key={col.id} className="gs-matrix-th gs-matrix-th-cap !min-w-[48px]">
                          {col.shortLabel}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {selectedEntries.map((entry, idx) => (
                      <tr key={makePoolRowKey(entry.providerId, entry.modelId)} className="gs-matrix-row !h-[40px]">
                        <td className="gs-matrix-td-model !py-1.5">
                          <span className="text-[11.5px] font-medium text-[var(--gs-text-strong)] truncate block max-w-[180px]">
                            #{idx + 1} {entry.modelId}
                          </span>
                        </td>
                        {MATRIX_CORE_COLUMN_DEFS.map((col) => (
                          <td key={col.id} className="gs-matrix-td-cell !py-1.5">
                            <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                              {formatDifficultyShort(entry.cells[col.id])}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gs-hairline)] pt-2.5">
                <span className="text-[11px] text-[var(--gs-text-muted)]">调度倾向</span>
                <StudioSelect
                  testId="onboarding-preset-select"
                  ariaLabel="调度倾向"
                  value={dispatchBias}
                  disabled={!canManage}
                  size="sm"
                  onChange={(val) => setDispatchBias(val as DispatchBias)}
                  options={DISPATCH_BIAS_OPTIONS.map((item) => ({
                    value: item.value,
                    label: item.label,
                    hint: item.description,
                  }))}
                  className="w-36"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
