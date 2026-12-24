import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DispatchPreset } from "@gamestudio/protocol";
import {
  api,
  type DiscoveredProviderInfo,
  type EffectiveModelCatalogResponse,
} from "../../../lib/api";
import { DISPATCH_PRESET_OPTIONS } from "../../../lib/capability-dispatch-ui";
import { useStudio } from "../../../lib/store";
import { StudioIcon, type StudioIconName } from "../../icons";
import { sanitizeCleanBaseModels } from "../../settings/SettingsControls";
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

  const [selectedProviderId, setSelectedProviderId] = useState(
    () => summary.selectedProviderId ?? studioSettings?.dispatcherAgent ?? "",
  );
  const [selectedModelId, setSelectedModelId] = useState(
    () => summary.selectedModelId ?? studioSettings?.dispatcherModel ?? "",
  );
  const [selectedPreset, setSelectedPreset] = useState<DispatchPreset>(
    () =>
      (summary.dispatchPreset as DispatchPreset | undefined) ??
      studioSettings?.dispatchPreset ??
      "balanced",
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
            ? api.getRuntimeProviders(forceRefresh)
            : Promise.resolve({ driverName: "acp", providers: [] }),
          typeof api.getModelCatalog === "function"
            ? api.getModelCatalog(forceRefresh)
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
            setSelectedProviderId(recommended.id);
            const fallbackModel =
              summary.selectedModelId ??
              (matchedPreferred ? studioSettings?.dispatcherModel ?? "" : "") ??
              recommended.defaultModelId ??
              "";
            setSelectedModelId(
              fallbackModel || recommended.defaultModelId || "",
            );
          }
          if (nextCatalog?.dispatchPreset && !summary.dispatchPreset) {
            setSelectedPreset(nextCatalog.dispatchPreset);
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
    [
      studioSettings?.dispatcherAgent,
      studioSettings?.dispatcherModel,
      summary.dispatchPreset,
      summary.selectedModelId,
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

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId],
  );

  const totalModelCount = useMemo(() => {
    if (catalog && Array.isArray(catalog.models) && catalog.models.length > 0) {
      return catalog.models.filter((m) => m.enabled).length;
    }
    return availableProviders.reduce(
      (sum, p) => sum + (p.models?.length ?? 0),
      0,
    );
  }, [availableProviders, catalog]);

  const modelOptions = useMemo(() => {
    const rawModels =
      selectedProvider?.models && selectedProvider.models.length > 0
        ? selectedProvider.models
        : catalog?.models
            ?.filter((m) => m.providerId === selectedProviderId && m.enabled)
            .map((m) => ({
              id: m.modelId,
              name: m.displayName || m.modelId,
              displayName: m.displayName,
              group: m.group,
              defaultEffort: m.defaultEffort,
              supportedEfforts: m.supportedEfforts,
            })) ?? [];
    const clean = sanitizeCleanBaseModels(rawModels);
    return [
      { value: "", label: "自动选择已认证默认模型" },
      ...clean.map((m) => ({
        value: m.id,
        label: m.displayName || m.name || m.id,
      })),
    ];
  }, [catalog?.models, selectedProvider?.models, selectedProviderId]);

  const handleSelectProvider = (providerId: string) => {
    setSelectedProviderId(providerId);
    const nextProv = providers.find((p) => p.id === providerId);
    setSelectedModelId(nextProv?.defaultModelId ?? "");
  };

  useEffect(() => {
    onRegisterBeforeNext(async () => {
      onPatchSummary({
        selectedProviderId: selectedProviderId || undefined,
        selectedModelId: selectedModelId || "",
        dispatchPreset: selectedPreset,
      });
      if (
        !canManage ||
        !selectedProviderId ||
        availableProviders.length === 0 ||
        typeof api.updateStudioSettings !== "function"
      ) {
        return true;
      }
      try {
        const res = await api.updateStudioSettings({
          dispatcherAgent: selectedProviderId,
          dispatcherModel: selectedModelId,
          workerAgent: selectedProviderId,
          workerModel: selectedModelId,
          dispatchPreset: selectedPreset,
        });
        if (res?.settings) {
          setStudioSettingsSnapshot(res.settings);
        }
        return true;
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : "保存默认执行器设置失败",
        );
        return false;
      }
    });
    return () => onRegisterBeforeNext(null);
  }, [
    availableProviders.length,
    canManage,
    onPatchSummary,
    onRegisterBeforeNext,
    selectedModelId,
    selectedPreset,
    selectedProviderId,
    setStudioSettingsSnapshot,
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
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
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
            const isSelected = prov.id === selectedProviderId;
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
                onClick={() => handleSelectProvider(prov.id)}
                className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition min-w-0 ${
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

      {/* 默认总控 / 模型 / 策略选择 */}
      {!loading && availableProviders.length > 0 && (
        <div className="gs-settings-list">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2 px-4 py-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--gs-text)]">默认执行器</div>
              <div className="mt-0.5 text-[11px] gs-text-muted">
                推荐用于项目总控与日常研发任务的默认 CLI
              </div>
            </div>
            <div className="w-full sm:w-[240px] max-w-full min-w-0">
              <StudioSelect
                testId="onboarding-provider-select"
                ariaLabel="默认执行器"
                value={selectedProviderId}
                disabled={!canManage}
                onChange={handleSelectProvider}
                options={availableProviders.map((p) => ({
                  value: p.id,
                  label: p.displayName,
                }))}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2 px-4 py-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--gs-text)]">默认模型</div>
              <div className="mt-0.5 text-[11px] gs-text-muted">
                留空则沿用所选 CLI 自身的推荐默认模型
              </div>
            </div>
            <div className="w-full sm:w-[240px] max-w-full min-w-0">
              <StudioSelect
                testId="onboarding-model-select"
                ariaLabel="默认模型"
                value={selectedModelId}
                disabled={!canManage}
                onChange={setSelectedModelId}
                options={modelOptions}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2 px-4 py-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--gs-text)]">调度策略预设</div>
              <div className="mt-0.5 text-[11px] gs-text-muted">
                可随时在「设置 → CLI 与模型」调整能力梯队与活动路由
              </div>
            </div>
            <div className="w-full sm:w-[240px] max-w-full min-w-0">
              <StudioSelect
                testId="onboarding-preset-select"
                ariaLabel="调度策略预设"
                value={selectedPreset}
                disabled={!canManage}
                onChange={(val) => setSelectedPreset(val as DispatchPreset)}
                options={DISPATCH_PRESET_OPTIONS.map((item) => ({
                  value: item.value,
                  label: item.label,
                  hint: item.description,
                }))}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
