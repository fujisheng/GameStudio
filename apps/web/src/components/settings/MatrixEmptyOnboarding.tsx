import { useCallback, useEffect, useMemo, useState } from "react";
import type { ModelPoolConfig, ProviderCapabilityId } from "@gamestudio/protocol";
import {
  api,
  type DiscoveredCatalogModelEntry,
  type ProviderCatalogSummary,
} from "../../lib/api";
import { formatProviderShortLabel } from "../../lib/capability-dispatch-ui";
import {
  MATRIX_CORE_COLUMN_DEFS,
  buildMatrixRowFromCatalogModel,
  formatContextWindowBadge,
  makePoolRowKey,
  pickRecommendedStarterModels,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";

export interface MatrixEmptyOnboardingProps {
  canManage: boolean;
  onConfirmPool: (nextPool: ModelPoolConfig) => void;
}

export function MatrixEmptyOnboarding({
  canManage,
  onConfirmPool,
}: MatrixEmptyOnboardingProps) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderCatalogSummary[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredCatalogModelEntry[]>([]);
  const [query, setQuery] = useState("");
  const [familyFilter, setFamilyFilter] = useState<"all" | "gemini" | "claude" | "deepseek">("all");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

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
            inPool: false,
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "探测可用模型失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog(false);
  }, [loadCatalog]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return discovered.filter((m) => {
      if (familyFilter === "gemini" && !/gemini/i.test(m.modelId)) return false;
      if (familyFilter === "claude" && !/claude|opus|sonnet|haiku/i.test(m.modelId))
        return false;
      if (familyFilter === "deepseek" && !/deepseek/i.test(m.modelId)) return false;
      if (q) {
        const hay = `${m.providerId} ${m.modelId} ${m.displayName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [discovered, query, familyFilter]);

  const toggleKey = (providerId: string, modelId: string) => {
    const key = makePoolRowKey(providerId, modelId);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleQuickSelectRecommended = () => {
    const starters = pickRecommendedStarterModels(discovered, providers);
    if (starters.length === 0) return;
    onConfirmPool({
      entries: starters,
      preferredFamilies: starters.some((e) => /gemini/i.test(e.modelId))
        ? ["gemini"]
        : [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    });
  };

  const handleContinue = () => {
    const entries = discovered
      .filter((m) => selectedKeys.has(makePoolRowKey(m.providerId, m.modelId)))
      .map((m) => {
        const cliCaps: ReadonlyArray<ProviderCapabilityId> =
          providers.find((p) => p.id === m.providerId)?.capabilities ?? [];
        return buildMatrixRowFromCatalogModel(m, cliCaps);
      });
    if (entries.length === 0) return;
    onConfirmPool({
      entries,
      preferredFamilies: entries.some((e) => /gemini/i.test(e.modelId))
        ? ["gemini"]
        : [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    });
  };

  return (
    <section
      id="settings-capability-matrix-section"
      data-testid="matrix-empty-onboarding"
      className="gs-empty-matrix-card gs-squircle"
    >
      {/* 顶部两步引导条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--gs-hairline)] px-5 py-3.5 bg-[color-mix(in_srgb,var(--gs-surface-subtle)_52%,var(--gs-surface))]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="gs-empty-matrix-step" data-active="true">
            <span className="gs-empty-matrix-step-num">1</span>
            <span>选择你要使用的模型</span>
          </span>
          <StudioIcon name="chevron-right" size="xs" tone="muted" />
          <span className="gs-empty-matrix-step">
            <span className="gs-empty-matrix-step-num">2</span>
            <span>配置模型池与调度</span>
          </span>
        </div>

        <Button
          variant="ghost"
          size="sm"
          leadingIcon="refresh"
          loading={refreshing}
          disabled={refreshing || loading}
          testId="matrix-empty-refresh"
          onClick={() => void loadCatalog(true)}
        >
          刷新探测
        </Button>
      </div>

      <div className="p-5 space-y-4">
        {/* 引导说明 + 一键推荐 */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]">
              先选择你要使用的模型
            </h2>
            <p className="text-[12px] text-[var(--gs-text-muted)] leading-relaxed">
              未勾选的模型将在聊天、总控、成员设置等全站界面彻底隐藏，保持视野纯净。
            </p>
          </div>
          {discovered.length > 0 && canManage && (
            <Button
              variant={selectedKeys.size > 0 ? "ghost" : "primary"}
              size="md"
              leadingIcon="sparkles"
              testId="matrix-empty-quick-select"
              title="快速选用推荐模型"
              onClick={handleQuickSelectRecommended}
              className="shrink-0"
            >
              选用推荐
            </Button>
          )}
        </div>

        {/* 搜索 + 家族筛选 */}
        {discovered.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <StudioIcon
                name="search"
                size="xs"
                tone="muted"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              />
              <input
                type="text"
                value={query}
                data-testid="matrix-empty-search"
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索模型…"
                className="gs-input h-9 sm:h-8 w-full rounded-lg pl-8 pr-3 text-base sm:text-[12px]"
              />
            </div>
            <StudioSelect
              testId="matrix-empty-family-select"
              ariaLabel="按模型家族筛选"
              leadingIcon="filter"
              size="sm"
              value={familyFilter}
              onChange={(val) =>
                setFamilyFilter(val as "all" | "gemini" | "claude" | "deepseek")
              }
              options={[
                { value: "all", label: "全部家族" },
                { value: "gemini", label: "Gemini" },
                { value: "claude", label: "Claude" },
                { value: "deepseek", label: "DeepSeek" },
              ]}
              className="w-[136px] shrink-0 !h-9 sm:!h-8"
            />
          </div>
        )}

        {error && (
          <div className="gs-callout gs-callout-danger rounded-lg px-3 py-2 text-xs">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--gs-text-muted)]">
            <StudioIcon name="loader" size="sm" spin />
            <span>正在探测本机 CLI 与模型…</span>
          </div>
        ) : discovered.length === 0 ? (
          <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-6 text-center space-y-2">
            <div className="text-[13px] font-medium text-[var(--gs-text-strong)]">
              暂未探测到可用模型
            </div>
            <p className="text-[12px] text-[var(--gs-text-muted)]">
              请确认已安装并登录本机 ACP CLI（Antigravity / OpenCode / Claude Code / Codex），然后点击「刷新探测」。
            </p>
          </div>
        ) : (
          <div className="max-h-[360px] overflow-y-auto gs-scroll-chain-y grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-0.5">
            {filtered.map((m) => {
              const key = makePoolRowKey(m.providerId, m.modelId);
              const checked = selectedKeys.has(key);
              const ctxLabel = formatContextWindowBadge(m.contextWindowK);
              return (
                <button
                  key={key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={!canManage}
                  data-testid={`matrix-empty-row-${m.providerId}::${m.modelId}`}
                  data-selected={checked ? "true" : "false"}
                  onClick={() => toggleKey(m.providerId, m.modelId)}
                  className="gs-picker-row !border-0 !shadow-none"
                >
                  <span className="gs-picker-check" aria-hidden="true">
                    {checked && <StudioIcon name="check" size="xs" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))] truncate">
                        {m.displayName || m.modelId}
                      </span>
                      {m.authStatus === "unauthenticated" && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--warning,var(--gs-warning))]">
                          <StatusDot tone="warning" size={6} />
                          <span>未鉴权</span>
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--gs-text-muted)]">
                      <span>{formatProviderShortLabel(m.providerId, providers)}</span>
                      {ctxLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{ctxLabel}</span>
                        </>
                      )}
                      {m.isFreeTier && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>免费</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 底部主动作栏 */}
      <div className="flex items-center justify-between gap-3 border-t border-[var(--gs-hairline)] px-5 py-3 bg-[color-mix(in_srgb,var(--gs-surface-subtle)_42%,var(--gs-surface))]">
        <span className="text-[12px] text-[var(--gs-text-muted)] tabular-nums">
          已勾选 {selectedKeys.size} 个模型
        </span>
        <Button
          variant={selectedKeys.size > 0 ? "primary" : "ghost"}
          size="md"
          trailingIcon="arrow-right"
          disabled={!canManage || selectedKeys.size === 0}
          testId="matrix-empty-continue"
          title="进入模型池与调度"
          onClick={handleContinue}
        >
          进入模型池
        </Button>
      </div>
    </section>
  );
}
