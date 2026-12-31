import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isModelSelectedInPool, type ModelPoolConfig, type ProviderCapabilityId } from "@gamestudio/protocol";
import {
  api,
  type DiscoveredCatalogModelEntry,
  type ProviderCatalogSummary,
} from "../../lib/api";
import {
  PROVIDER_CAPABILITY_LABELS,
  formatProviderShortLabel,
} from "../../lib/capability-dispatch-ui";
import {
  MATRIX_CORE_COLUMN_DEFS,
  buildMatrixRowFromCatalogModel,
  findModelBindingUsages,
  formatContextWindowBadge,
  insertSelectedModel,
  removeSelectedModel,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { Dialog } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { IconActionButton } from "../ui/IconActionButton";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import type { StudioSelectOptionOrGroup } from "../../lib/select-controls";
import { SettingsSwitch } from "./SettingsControls";

export interface ModelPickerModalProps {
  open: boolean;
  modelPool: ModelPoolConfig;
  canManage: boolean;
  pinnedCoordinator?: { providerId: string; modelId: string } | null;
  onChangeModelPool: (nextPool: ModelPoolConfig) => void;
  onRefreshDone?: () => void;
  onClose: () => void;
}

type QuickFilterId = "all" | "gemini" | "claude" | "deepseek" | "video" | `cli:${string}`;

function formatCellPreview(defaultCells: Record<string, string>): string {
  const matched: string[] = [];
  for (const col of MATRIX_CORE_COLUMN_DEFS) {
    if (defaultCells[col.id]) matched.push(col.shortLabel);
  }
  return matched.length > 0 ? matched.join(" · ") : "通用";
}

export function ModelPickerModal({
  open,
  modelPool,
  canManage,
  pinnedCoordinator = null,
  onChangeModelPool,
  onRefreshDone,
  onClose,
}: ModelPickerModalProps) {
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderCatalogSummary[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredCatalogModelEntry[]>([]);

  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<QuickFilterId>("all");
  const [hideUnauth, setHideUnauth] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const loadCatalog = useCallback(async (forceRefresh: boolean) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await api.getModelCatalog(forceRefresh, {
        includeUnselected: true,
      });
      setProviders(res.providers ?? []);
      if (Array.isArray(res.discoveredModels)) {
        setDiscovered(res.discoveredModels);
      } else {
        setDiscovered(
          (res.models ?? []).map((m) => ({
            ...m,
            inPool: isModelSelectedInPool(modelPool, m.providerId, m.modelId),
            authStatus: "unknown" as const,
            isFreeTier: m.defaultTier === "free",
            isNew: false,
            defaultCells: Object.fromEntries(
              MATRIX_CORE_COLUMN_DEFS.filter((c) => m.capabilities.includes(c.id)).map(
                (c) => [c.id, m.defaultTier === "free" ? "low" : m.defaultTier],
              ),
            ),
          })),
        );
      }
      if (forceRefresh) onRefreshDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载已探测模型列表失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onRefreshDone]);

  useEffect(() => {
    if (!open) return;
    void loadCatalog(false);
    const timer = window.setTimeout(() => {
      searchRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, loadCatalog]);

  const filterOptions = useMemo<StudioSelectOptionOrGroup[]>(() => {
    const cliOptions = providers
      .filter((p) => discovered.some((m) => m.providerId === p.id))
      .map((p) => ({
        value: `cli:${p.id}`,
        label: formatProviderShortLabel(p.id, providers),
      }));
    const groups: StudioSelectOptionOrGroup[] = [
      { value: "all", label: "全部模型" },
      {
        label: "按家族与能力",
        options: [
          { value: "gemini", label: "Gemini" },
          { value: "claude", label: "Claude" },
          { value: "deepseek", label: "DeepSeek" },
          { value: "video", label: "生视频" },
        ],
      },
    ];
    if (cliOptions.length > 0) {
      groups.push({
        label: "按 CLI 来源",
        options: cliOptions,
      });
    }
    return groups;
  }, [providers, discovered]);

  const groupedFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = discovered.filter((m) => {
      if (hideUnauth && m.authStatus === "unauthenticated") return false;
      if (activeFilter === "gemini" && !/gemini/i.test(m.modelId)) return false;
      if (activeFilter === "claude" && !/claude|opus|sonnet|haiku/i.test(m.modelId))
        return false;
      if (activeFilter === "deepseek" && !/deepseek/i.test(m.modelId)) return false;
      if (activeFilter === "video" && !m.defaultCells.video_generation) return false;
      if (activeFilter.startsWith("cli:") && m.providerId !== activeFilter.slice(4))
        return false;
      if (q) {
        const hay = `${m.providerId} ${m.modelId} ${m.displayName} ${m.group ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const groups: Array<{
      provider: ProviderCatalogSummary;
      models: DiscoveredCatalogModelEntry[];
    }> = [];
    const byProv = new Map<string, DiscoveredCatalogModelEntry[]>();
    for (const m of filtered) {
      const list = byProv.get(m.providerId) ?? [];
      list.push(m);
      byProv.set(m.providerId, list);
    }
    for (const p of providers) {
      const list = byProv.get(p.id);
      if (list && list.length > 0) {
        groups.push({ provider: p, models: list });
      }
    }
    return groups;
  }, [discovered, providers, hideUnauth, activeFilter, query]);

  const handleToggleModel = (
    model: DiscoveredCatalogModelEntry,
    cliCapabilities: ReadonlyArray<ProviderCapabilityId>,
  ) => {
    if (!canManage) return;
    const selected = isModelSelectedInPool(modelPool, model.providerId, model.modelId);
    if (selected) {
      const res = removeSelectedModel(modelPool, model.providerId, model.modelId);
      onChangeModelPool(res.nextPool);
    } else {
      const entry = buildMatrixRowFromCatalogModel(model, cliCapabilities);
      onChangeModelPool(insertSelectedModel(modelPool, entry));
    }
  };

  return (
    <Dialog
      open={open}
      size="lg"
      presentation="auto"
      title="添加模型到模型池"
      description="仅池内模型可被调度并在全站选择器中出现，移出后立即隐藏并自动顺延。"
      testId="model-picker-modal"
      onClose={onClose}
      className="gs-modal-fixed-height"
      bodyClassName="flex min-h-0 flex-1 flex-col !overflow-hidden !p-0"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span
            data-testid="model-picker-selected-count"
            className="text-xs text-[var(--gs-text-muted)] tabular-nums"
          >
            已选 {modelPool.entries.length} 个模型
          </span>
          <Button
            variant="primary"
            size="md"
            testId="model-picker-done"
            onClick={onClose}
          >
            完成
          </Button>
        </div>
      }
    >
      <div className="shrink-0 space-y-2.5 gs-hairline-b px-4 pt-1 pb-3 text-xs">
        {/* 搜索与刷新栏 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <StudioIcon
              name="search"
              size="xs"
              tone="muted"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
            />
            <input
              ref={searchRef}
              type="text"
              value={query}
              data-testid="model-picker-search"
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模型名称、ID 或家族…"
              aria-label="搜索已探测模型"
              className="gs-input h-9 sm:h-8 w-full rounded-lg pl-8 pr-3 text-base sm:text-[12px]"
            />
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <StudioSelect
              testId="model-picker-filter-select"
              ariaLabel="筛选模型家族或 CLI 来源"
              leadingIcon="filter"
              size="sm"
              value={activeFilter}
              onChange={(next) => setActiveFilter(next as QuickFilterId)}
              options={filterOptions}
              preferredMenuWidth={200}
              className="w-[152px] shrink-0 !h-9 sm:!h-8"
              menuClassName="!z-[110]"
            />
            {activeFilter !== "all" && (
              <IconActionButton
                icon="close"
                size="sm"
                label="清除模型筛选"
                testId="model-picker-filter-clear"
                onClick={() => setActiveFilter("all")}
              />
            )}
          </div>

          <div className="flex items-center gap-2 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 h-9 sm:h-8">
            <SettingsSwitch
              testId="model-picker-hide-unauth"
              ariaLabel="隐藏未鉴权"
              checked={hideUnauth}
              onChange={setHideUnauth}
            />
            <span className="text-[11px] text-[var(--gs-text-secondary)] whitespace-nowrap">
              隐藏未鉴权
            </span>
          </div>

          <Button
            variant="ghost"
            size="md"
            leadingIcon="refresh"
            loading={refreshing}
            disabled={refreshing || loading}
            testId="model-picker-refresh"
            onClick={() => void loadCatalog(true)}
            className="!h-9 sm:!h-8"
          >
            刷新探测
          </Button>
        </div>

        {error && (
          <div className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs">
            <span>{error}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadCatalog(false)}
            >
              重试
            </Button>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 text-xs">
        {loading && discovered.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[var(--gs-text-muted)]">
            <StudioIcon name="loader" size="sm" spin />
            <span>正在扫描已探测模型…</span>
          </div>
        ) : groupedFiltered.length === 0 ? (
          <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] py-10 text-center text-[12px] text-[var(--gs-text-muted)]">
            没有匹配的模型，试试切换筛选条件或点击「刷新探测」。
          </div>
        ) : (
          <div className="space-y-4">
            {groupedFiltered.map(({ provider, models }) => (
              <div key={provider.id} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <StatusDot
                      tone={provider.available ? "success" : "neutral"}
                      size={6}
                    />
                    <span className="text-[12px] font-semibold text-[var(--gs-text-strong)]">
                      {formatProviderShortLabel(provider.id, providers)}
                    </span>
                    {provider.version && (
                      <span className="font-mono text-[11px] text-[var(--gs-text-subtle)]">
                        v{provider.version}
                      </span>
                    )}
                    {!provider.available && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--warning,var(--gs-warning))]">
                        <StatusDot tone="warning" size={6} />
                        <span>未就绪</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {provider.capabilities.slice(0, 6).map((cap, capIdx) => (
                      <span key={cap} className="inline-flex items-center gap-1.5">
                        {capIdx > 0 && (
                          <span aria-hidden="true" className="opacity-50">
                            ·
                          </span>
                        )}
                        <span>{PROVIDER_CAPABILITY_LABELS[cap] ?? cap}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  {models.map((m) => {
                    const selected = isModelSelectedInPool(
                      modelPool,
                      m.providerId,
                      m.modelId,
                    );
                    const ctxLabel = formatContextWindowBadge(m.contextWindowK);
                    const usages = selected
                      ? findModelBindingUsages(m.providerId, m.modelId, {
                          pinnedCoordinator: pinnedCoordinator ?? modelPool.pinnedCoordinator,
                        })
                      : [];
                    return (
                      <button
                        key={`${m.providerId}::${m.modelId}`}
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        disabled={!canManage}
                        data-testid={`model-picker-row-${m.providerId}::${m.modelId}`}
                        data-selected={selected ? "true" : "false"}
                        onClick={() => handleToggleModel(m, provider.capabilities)}
                        className="gs-picker-row !border-0 !shadow-none"
                      >
                        <span className="gs-picker-check" aria-hidden="true">
                          {selected && <StudioIcon name="check" size="xs" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))] truncate">
                              {m.displayName || m.modelId}
                            </span>
                            {m.isNew && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--brand,var(--gs-accent-text))]">
                                <StatusDot tone="accent" size={6} />
                                <span>新发现</span>
                              </span>
                            )}
                            {m.authStatus === "unauthenticated" && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--warning,var(--gs-warning))]">
                                <StatusDot tone="warning" size={6} />
                                <span>未鉴权</span>
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--gs-text-muted)]">
                            <span className="font-mono text-[11px] truncate max-w-[260px]">
                              {m.modelId}
                            </span>
                            {ctxLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{ctxLabel}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{formatCellPreview(m.defaultCells)}</span>
                            {m.isFreeTier && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>免费</span>
                              </>
                            )}
                          </div>
                          {usages.length > 0 && (
                            <div className="mt-1 text-[11px] text-[var(--warning,var(--gs-warning))]">
                              正被「{usages.join("、")}」引用，取消后将自动回退
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
