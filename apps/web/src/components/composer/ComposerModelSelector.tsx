import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  filterProvidersToSelectedPool,
  isModelSelectedInPool,
  parseModelDisplayMeta,
  type DiscoveredModelEffortOption,
  type ModelPoolConfig,
  type ModelSwitchMode,
} from "@gamestudio/protocol";
import { hasVisionModelHint } from "../../lib/capability-dispatch-labels";
import type {
  DiscoveredProviderInfo,
  DiscoveredProviderModel,
} from "../../lib/api";
import { StudioIcon } from "../icons";
import { sanitizeCleanBaseModels } from "../settings/SettingsControls";
import { useIsCompactViewport } from "../ui/Sheet";

function resolveRawEffortLabel(value: string, name?: string | null): string {
  const cleanName = typeof name === "string" ? name.trim() : "";
  return cleanName || value.trim();
}

export interface ComposerModelSwitchResult {
  switchMode?: ModelSwitchMode | null;
  sessionPreserved?: boolean;
}

export interface ComposerModelSelectorProps {
  providerId: string;
  modelId: string;
  modelLabel: string;
  modelEffort?: string | null;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  modelPool?: ModelPoolConfig | null;
  showAutoOption?: boolean;
  canSwitch: boolean;
  disabledReason?: string | null;
  switching?: boolean;
  isLiveSession?: boolean;
  compact?: boolean;
  onOpenMenu?: () => void;
  onSwitch: (target: {
    mode?: "manual" | "auto";
    providerId: string;
    modelId: string;
    modelEffort: string;
  }) => Promise<ComposerModelSwitchResult | void> | ComposerModelSwitchResult | void;
}

function formatCliTabShortLabel(provider: DiscoveredProviderInfo): string {
  const raw = (provider.displayName || provider.id || "").trim();
  const stripped = raw.replace(/\s+ACP$/i, "").trim();
  return stripped || provider.id;
}

function computePortalPosition(
  triggerEl: HTMLElement | null,
  menuWidth: number,
  estimatedHeight = 320,
): CSSProperties {
  if (!triggerEl || typeof window === "undefined") {
    return { position: "fixed", left: 16, bottom: 72, width: menuWidth, zIndex: 90 };
  }
  const rect = triggerEl.getBoundingClientRect();
  const shellEl = triggerEl.closest<HTMLElement>('[data-chat-composer-shell="true"]');
  const shellRect = shellEl?.getBoundingClientRect() ?? null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const safeWidth = Math.min(menuWidth, Math.max(200, vw - 16));
  const left = Math.max(8, Math.min(rect.left, vw - safeWidth - 8));
  // 优先以整张输入卡片顶边为基准向上弹出，避免浮层压住输入框正文与占位符
  const topAnchor = shellRect ? shellRect.top : rect.top;
  const spaceAbove = topAnchor - 12;
  const spaceBelow = vh - rect.bottom - 12;
  if (spaceAbove >= Math.min(estimatedHeight, 220) || spaceAbove >= spaceBelow) {
    return {
      position: "fixed",
      left,
      bottom: Math.max(8, vh - topAnchor + 8),
      width: safeWidth,
      maxHeight: Math.max(180, Math.min(410, spaceAbove)),
      zIndex: 90,
      transformOrigin: "bottom left",
    };
  }
  return {
    position: "fixed",
    left,
    top: Math.max(8, rect.bottom + 8),
    width: safeWidth,
    maxHeight: Math.max(160, Math.min(410, spaceBelow)),
    zIndex: 90,
    transformOrigin: "top left",
  };
}

/**
 * Codex 风格轻量模型与推理档位切换器：
 * - 默认克制透明底文字触发器 + chevron-down，无厚重外框，严禁混用 gs-badge-*
 * - Portal 挂载到 document.body，防止右侧停靠抽屉 overflow-hidden 裁切
 * - 支持多 CLI 标签切换、>=8 模型自动搜索、分组干净基础模型列表与推理档位联动
 */
export function ComposerModelSelector({
  providerId,
  modelId,
  modelLabel,
  modelEffort = null,
  providers,
  modelPool = null,
  showAutoOption = true,
  canSwitch,
  disabledReason = null,
  switching = false,
  isLiveSession = false,
  compact = false,
  onOpenMenu,
  onSwitch,
}: ComposerModelSelectorProps) {
  const isCompactViewport = useIsCompactViewport();
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);
  const [activeCliTab, setActiveCliTab] = useState(providerId);
  const [searchQuery, setSearchQuery] = useState("");
  const [feedbackText, setFeedbackText] = useState<string | null>(null);
  const [localSwitching, setLocalSwitching] = useState(false);
  const [modelMenuStyle, setModelMenuStyle] = useState<CSSProperties>({});
  const [effortMenuStyle, setEffortMenuStyle] = useState<CSSProperties>({});

  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const effortTriggerRef = useRef<HTMLButtonElement | null>(null);
  const effortMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!modelMenuOpen) {
      setActiveCliTab(providerId);
    }
  }, [providerId, modelMenuOpen]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showFeedback = useCallback((text: string) => {
    setFeedbackText(text);
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setFeedbackText(null);
      feedbackTimerRef.current = null;
    }, 2400);
  }, []);

  const scopedProviders = useMemo(() => {
    if (!modelPool) return providers;
    return filterProvidersToSelectedPool(providers, modelPool);
  }, [providers, modelPool]);

  const effectiveProviders = useMemo(() => {
    const withModels = scopedProviders.filter(
      (p) => Array.isArray(p.models) && p.models.length > 0,
    );
    const baseList = withModels.length > 0 ? withModels : scopedProviders;
    const byId = new Map<string, DiscoveredProviderInfo>();
    for (const p of baseList) {
      byId.set(p.id, p);
    }
    if (providerId && !byId.has(providerId) && !modelPool) {
      byId.set(providerId, {
        id: providerId,
        displayName: providerId,
        available: true,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [],
      });
    }
    return Array.from(byId.values());
  }, [scopedProviders, providerId, modelPool]);

  const isCurrentBindingStale = useMemo(() => {
    if (!modelPool || !modelId.trim() || !providerId.trim()) return false;
    return !isModelSelectedInPool(modelPool, providerId, modelId);
  }, [modelPool, providerId, modelId]);

  const currentProvider = useMemo(
    () =>
      effectiveProviders.find((p) => p.id === providerId) ??
      effectiveProviders[0] ??
      null,
    [effectiveProviders, providerId],
  );

  const selectedTabProvider = useMemo(
    () =>
      effectiveProviders.find((p) => p.id === activeCliTab) ??
      currentProvider,
    [effectiveProviders, activeCliTab, currentProvider],
  );

  const currentModelMeta = useMemo(() => {
    const list = currentProvider?.models ?? [];
    const trimmed = modelId.trim().toLowerCase();
    if (!trimmed) return null;
    return list.find((m) => m.id.toLowerCase() === trimmed) ?? null;
  }, [currentProvider, modelId]);

  const supportedEfforts: ReadonlyArray<DiscoveredModelEffortOption> =
    currentModelMeta?.supportedEfforts ?? [];

  const cleanTabModels = useMemo(() => {
    const raw = selectedTabProvider?.models ?? [];
    return sanitizeCleanBaseModels(raw);
  }, [selectedTabProvider]);

  const showSearch = cleanTabModels.length >= 8;

  const groupedTabModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? cleanTabModels.filter((m) => {
          const parsed = parseModelDisplayMeta(m.id, m.name);
          const hay = `${m.id} ${m.name} ${parsed.displayName} ${m.group ?? parsed.group ?? ""}`.toLowerCase();
          return hay.includes(q);
        })
      : cleanTabModels;

    const flat: Array<{ model: DiscoveredProviderModel; displayName: string }> = [];
    const groups = new Map<
      string,
      Array<{ model: DiscoveredProviderModel; displayName: string }>
    >();

    for (const m of filtered) {
      const parsed = parseModelDisplayMeta(m.id, m.name);
      const displayName = m.displayName?.trim() || parsed.displayName;
      const groupName = m.group !== undefined ? m.group : parsed.group;
      if (groupName) {
        const list = groups.get(groupName) ?? [];
        list.push({ model: m, displayName });
        groups.set(groupName, list);
      } else {
        flat.push({ model: m, displayName });
      }
    }
    return { flat, groups, totalCount: filtered.length };
  }, [cleanTabModels, searchQuery]);

  const syncModelMenuPosition = useCallback(() => {
    setModelMenuStyle(computePortalPosition(modelTriggerRef.current, 360, 360));
  }, []);

  const syncEffortMenuPosition = useCallback(() => {
    setEffortMenuStyle(computePortalPosition(effortTriggerRef.current, 184, 240));
  }, []);

  useLayoutEffect(() => {
    if (!modelMenuOpen || isCompactViewport) return;
    syncModelMenuPosition();
  }, [isCompactViewport, modelMenuOpen, activeCliTab, searchQuery, syncModelMenuPosition]);

  useLayoutEffect(() => {
    if (!effortMenuOpen || isCompactViewport) return;
    syncEffortMenuPosition();
  }, [isCompactViewport, effortMenuOpen, syncEffortMenuPosition]);

  useEffect(() => {
    if (!modelMenuOpen && !effortMenuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        modelMenuOpen &&
        !modelTriggerRef.current?.contains(target) &&
        !modelMenuRef.current?.contains(target)
      ) {
        setModelMenuOpen(false);
        setSearchQuery("");
      }
      if (
        effortMenuOpen &&
        !effortTriggerRef.current?.contains(target) &&
        !effortMenuRef.current?.contains(target)
      ) {
        setEffortMenuOpen(false);
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setModelMenuOpen(false);
        setEffortMenuOpen(false);
        setSearchQuery("");
      }
    };

    const handleReposition = () => {
      if (modelMenuOpen) syncModelMenuPosition();
      if (effortMenuOpen) syncEffortMenuPosition();
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [
    modelMenuOpen,
    effortMenuOpen,
    syncModelMenuPosition,
    syncEffortMenuPosition,
  ]);

  useEffect(() => {
    if (modelMenuOpen && showSearch) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus({ preventScroll: true });
      }, 20);
      return () => clearTimeout(timer);
    }
  }, [modelMenuOpen, showSearch, activeCliTab]);

  const isBusy = switching || localSwitching;
  const triggerDisabled = !canSwitch || isBusy;

  const invokeSwitch = async (target: {
    mode?: "manual" | "auto";
    providerId: string;
    modelId: string;
    modelEffort: string;
  }) => {
    setModelMenuOpen(false);
    setEffortMenuOpen(false);
    setSearchQuery("");
    if (
      target.mode !== "auto" &&
      target.providerId === providerId &&
      target.modelId.trim() === modelId.trim() &&
      target.modelEffort.trim() === (modelEffort ?? "").trim()
    ) {
      return;
    }
    setLocalSwitching(true);
    try {
      const res = await onSwitch(target);
      if (target.mode === "auto") {
        showFeedback("已切回自动调度");
      } else if (res && typeof res === "object") {
        if (res.switchMode === "same_cli_hot_switch") {
          showFeedback("已无损热切换");
        } else if (
          res.switchMode === "cross_cli_handoff" ||
          res.switchMode === "same_cli_restart"
        ) {
          showFeedback("已保留工作区交接");
        }
      }
    } catch {
      showFeedback("切换失败");
    } finally {
      setLocalSwitching(false);
    }
  };

  const resolvedModelLabel = useMemo(() => {
    if (currentModelMeta) {
      return (
        currentModelMeta.displayName?.trim() ||
        currentModelMeta.name?.trim() ||
        modelLabel.trim() ||
        modelId.trim() ||
        "默认模型"
      );
    }
    return modelLabel.trim() || modelId.trim() || "默认模型";
  }, [currentModelMeta, modelId, modelLabel]);

  const providerPrefix = providerId || "acp";

  const currentEffortTrimmed = (modelEffort ?? "").trim();
  const effortDisplayLabel = useMemo(() => {
    if (currentEffortTrimmed) {
      const matched = supportedEfforts.find(
        (o) => o.value.toLowerCase() === currentEffortTrimmed.toLowerCase(),
      );
      return resolveRawEffortLabel(currentEffortTrimmed, matched?.name);
    }
    const def = currentModelMeta?.defaultEffort?.trim();
    if (def) {
      const matched = supportedEfforts.find(
        (o) => o.value.toLowerCase() === def.toLowerCase(),
      );
      return resolveRawEffortLabel(def, matched?.name);
    }
    return null;
  }, [currentEffortTrimmed, currentModelMeta?.defaultEffort, supportedEfforts]);

  const effortTriggerLabel = currentEffortTrimmed
    ? effortDisplayLabel || currentEffortTrimmed
    : effortDisplayLabel
      ? `默认 · ${effortDisplayLabel}`
      : "默认强度";

  const isSameTabAsCurrent =
    (selectedTabProvider?.id ?? providerId) === providerId;
  const isTabUnavailable = selectedTabProvider?.available === false;

  const renderModelOptionRow = (
    model: DiscoveredProviderModel,
    displayName: string,
  ) => {
    const selected =
      isSameTabAsCurrent &&
      model.id.trim().toLowerCase() === modelId.trim().toLowerCase();
    const effortCount = model.supportedEfforts?.length ?? 0;
    const hasVision = hasVisionModelHint(model.id, model.probedCapabilities);
    return (
      <button
        key={model.id}
        type="button"
        role="option"
        aria-selected={selected}
        disabled={isTabUnavailable}
        onClick={() => {
          if (isTabUnavailable) return;
          const nextEffort =
            currentEffortTrimmed &&
            model.supportedEfforts?.some(
              (o) => o.value.toLowerCase() === currentEffortTrimmed.toLowerCase(),
            )
              ? currentEffortTrimmed
              : "";
          void invokeSwitch({
            providerId: selectedTabProvider?.id ?? providerId,
            modelId: model.id,
            modelEffort: nextEffort,
          });
        }}
        className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] transition disabled:opacity-45 disabled:cursor-not-allowed ${
          selected ? "bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text-strong)]" : ""
        }`}
      >
        <span className="min-w-0 truncate">{displayName}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {hasVision && !selected && (
            <span className="text-[11px] gs-text-muted">视觉</span>
          )}
          {effortCount > 0 && !selected && (
            <span className="text-[11px] gs-text-muted tabular-nums">
              {effortCount} 级
            </span>
          )}
          {selected && (
            <StudioIcon
              name="check"
              size="xs"
              className="text-[var(--gs-text-strong)]"
            />
          )}
        </span>
      </button>
    );
  };

  const modelMenuInner = (
    <>
            {effectiveProviders.length > 1 && (
              <div className={`${isCompactViewport ? "mb-2 pb-1.5" : "mb-1.5 pb-1"} flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-[var(--gs-hairline)]`}>
                {effectiveProviders.map((prov) => {
                  const active = prov.id === (selectedTabProvider?.id ?? providerId);
                  const fullLabel = prov.displayName || prov.id;
                  const shortLabel = formatCliTabShortLabel(prov);
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      data-testid={`worker-model-cli-${prov.id}`}
                      aria-pressed={active}
                      title={
                        prov.available ? fullLabel : `${fullLabel}（未就绪）`
                      }
                      onClick={() => {
                        setActiveCliTab(prov.id);
                        setSearchQuery("");
                      }}
                      className={`gs-composer-picker-tab inline-flex ${isCompactViewport ? "min-h-[36px] px-2.5 text-[12px]" : "px-2 text-[11px]"} shrink-0 items-center gap-1 rounded-lg py-1 font-medium whitespace-nowrap transition ${
                        active ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-strong)]" : "gs-text-muted hover:text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
                      }`}
                    >
                      <span>{shortLabel}</span>
                      {!prov.available && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] opacity-65">
                          <span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-full bg-current opacity-70" />
                          <span>离线</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {showSearch && (
              <div className={isCompactViewport ? "mb-2" : "mb-1.5 px-0.5"}>
                <input
                  ref={searchInputRef}
                  type="text"
                  data-testid="worker-model-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索模型名称或分组…"
                  aria-label="搜索模型"
                  className={`gs-input w-full rounded-lg border ${isCompactViewport ? "h-10 px-3 text-sm" : "px-2.5 py-1 text-[12px]"}`}
                />
              </div>
            )}

            <div className={`min-h-0 flex-1 space-y-0.5 overflow-y-auto gs-scroll-pane ${isCompactViewport ? "" : "pr-0.5"}`}>
              {showAutoOption && (
                <button
                  type="button"
                  role="option"
                  data-testid="worker-model-auto-option"
                  aria-selected={!modelId.trim()}
                  onClick={() => {
                    void invokeSwitch({
                      mode: "auto",
                      providerId: "",
                      modelId: "",
                      modelEffort: "",
                    });
                  }}
                  className={`gs-composer-menu-item flex ${isCompactViewport ? "min-h-[44px] px-3 py-2 text-[13px]" : "px-2.5 py-1.5 text-[12px]"} w-full items-center justify-between gap-2 rounded-xl text-left transition ${
                    !modelId.trim()
                      ? "bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text-strong)]"
                      : ""
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <StudioIcon name="sparkles" size="xs" className="shrink-0 opacity-75" />
                    <span className="truncate">自动（按能力矩阵调度）</span>
                  </span>
                  {!modelId.trim() && (
                    <StudioIcon name="check" size="xs" className="shrink-0" />
                  )}
                </button>
              )}
              {isCurrentBindingStale && (
                <div className="mx-1 my-1 flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-2.5 py-1.5 text-[11px]">
                  <span data-testid="composer-model-stale-badge" className="text-[var(--gs-warning)]">
                    已移出我的模型
                  </span>
                  <button
                    type="button"
                    data-testid="composer-model-reset-auto"
                    onClick={() =>
                      void invokeSwitch({
                        mode: "auto",
                        providerId: "",
                        modelId: "",
                        modelEffort: "",
                      })
                    }
                    className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                  >
                    切回自动
                  </button>
                </div>
              )}

              {groupedTabModels.flat.map((item) =>
                renderModelOptionRow(item.model, item.displayName),
              )}

              {Array.from(groupedTabModels.groups.entries()).map(
                ([groupName, list]) => (
                  <div key={groupName} className="pt-1.5">
                    <div className="px-2.5 pb-0.5 text-[11px] font-semibold tracking-wide gs-text-muted">
                      {groupName}
                    </div>
                    {list.map((item) =>
                      renderModelOptionRow(item.model, item.displayName),
                    )}
                  </div>
                ),
              )}

              {groupedTabModels.totalCount === 0 && cleanTabModels.length > 0 && (
                <div className="px-2.5 py-3 text-center text-[11px] gs-text-muted">
                  未匹配到相关模型
                </div>
              )}
              {cleanTabModels.length === 0 && (
                <div className="px-2.5 py-2 text-[11px] gs-text-muted">
                  当前 CLI 未返回可选模型列表，可直接选用默认模型
                </div>
              )}
            </div>

            <div className="mt-1.5 border-t border-[var(--gs-hairline)] px-2 pt-1.5 text-[11px] gs-text-muted leading-snug">
              {isTabUnavailable
                ? "当前 CLI 未就绪，请先在设置中心检查"
                : isSameTabAsCurrent && isLiveSession
                  ? "同 CLI 活跃会话优先无损热切换"
                  : "切换不同 CLI 将保留工作区与会话历史交接"}
            </div>
    </>
  );

  const effortMenuInner = (
    <>
            <button
              type="button"
              role="option"
              aria-selected={!currentEffortTrimmed}
              onClick={() =>
                void invokeSwitch({
                  providerId,
                  modelId,
                  modelEffort: "",
                })
              }
              className={`gs-composer-menu-item flex ${isCompactViewport ? "min-h-[44px] px-3 py-2 text-[13px]" : "px-2.5 py-1.5 text-[12px]"} w-full items-center justify-between gap-2 rounded-xl text-left transition ${
                !currentEffortTrimmed
                  ? "bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text-strong)]"
                  : ""
              }`}
            >
              <span>默认</span>
              {!currentEffortTrimmed && (
                <StudioIcon name="check" size="xs" className="shrink-0" />
              )}
            </button>
            {supportedEfforts.map((opt) => {
              const label = resolveRawEffortLabel(opt.value, opt.name);
              const selected =
                currentEffortTrimmed.toLowerCase() === opt.value.toLowerCase();
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() =>
                    void invokeSwitch({
                      providerId,
                      modelId,
                      modelEffort: opt.value,
                    })
                  }
                  className={`gs-composer-menu-item flex ${isCompactViewport ? "min-h-[44px] px-3 py-2 text-[13px]" : "px-2.5 py-1.5 text-[12px]"} w-full items-center justify-between gap-2 rounded-xl text-left transition ${
                    selected
                      ? "bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text-strong)]"
                      : ""
                  }`}
                >
                  <span className="min-w-0 truncate">{label}</span>
                  {selected && (
                    <StudioIcon name="check" size="xs" className="shrink-0" />
                  )}
                </button>
              );
            })}
    </>
  );

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <button
        ref={modelTriggerRef}
        type="button"
        data-testid="worker-model-switcher-trigger"
        data-open={modelMenuOpen ? "true" : "false"}
        aria-haspopup="listbox"
        aria-expanded={modelMenuOpen}
        disabled={triggerDisabled}
        title={
          triggerDisabled && disabledReason
            ? disabledReason
            : `当前模型：${providerId} · ${resolvedModelLabel}（点击切换模型或 CLI）`
        }
        onClick={() => {
          if (triggerDisabled) return;
          setEffortMenuOpen(false);
          if (!modelMenuOpen) {
            onOpenMenu?.();
            setActiveCliTab(providerId);
            setSearchQuery("");
            setModelMenuOpen(true);
          } else {
            setModelMenuOpen(false);
          }
        }}
        className={`gs-composer-picker-btn inline-flex h-7 min-w-0 items-center gap-1 rounded-[7px] px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] ${
          compact ? "max-w-[140px]" : "max-w-[220px]"
        }`}
      >
        {isBusy ? (
          <StudioIcon name="loader" size="xs" spin className="shrink-0" />
        ) : (
          <StudioIcon name="cpu" size="xs" className="shrink-0 opacity-75" />
        )}
        <span className="min-w-0 truncate">
          {isBusy ? (
            "切换中…"
          ) : compact ? (
            resolvedModelLabel
          ) : (
            <>
              <span className="hidden sm:inline gs-text-muted font-normal">
                {providerPrefix} ·{" "}
              </span>
              <span>{resolvedModelLabel}</span>
            </>
          )}
        </span>
        {!isBusy && canSwitch && (
          <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-65" />
        )}
      </button>

      {isCurrentBindingStale && (
        <span
          data-testid="composer-model-stale-badge-inline"
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-1.5 py-0.5 text-[11px] text-[var(--gs-warning)]"
        >
          <span>已移出我的模型</span>
          {canSwitch && (
            <button
              type="button"
              data-testid="composer-model-reset-auto-inline"
              disabled={isBusy}
              onClick={() =>
                void invokeSwitch({
                  mode: "auto",
                  providerId: "",
                  modelId: "",
                  modelEffort: "",
                })
              }
              className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
            >
              切回自动
            </button>
          )}
        </span>
      )}

      {supportedEfforts.length > 0 && (
        <button
          ref={effortTriggerRef}
          type="button"
          data-testid="worker-effort-switcher-trigger"
          data-open={effortMenuOpen ? "true" : "false"}
          aria-haspopup="listbox"
          aria-expanded={effortMenuOpen}
          disabled={triggerDisabled}
          title="切换当前模型推理强度"
          onClick={() => {
            if (triggerDisabled) return;
            setModelMenuOpen(false);
            setEffortMenuOpen((prev) => !prev);
          }}
          className="gs-composer-picker-btn inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[7px] px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] whitespace-nowrap"
        >
          <span className="max-w-[96px] truncate">{effortTriggerLabel}</span>
          <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-65" />
        </button>
      )}

      {feedbackText && (
        <span
          role="status"
          aria-live="polite"
          data-testid="worker-model-switch-feedback"
          className="inline-flex shrink-0 items-center gap-1 px-1 text-[11px] gs-text-muted whitespace-nowrap"
        >
          {feedbackText}
        </span>
      )}

      {modelMenuOpen &&
        typeof document !== "undefined" &&
        createPortal(
          isCompactViewport ? (
            <div
              className="gs-modal-scrim fixed inset-0 z-[90] flex items-end justify-center"
              onClick={() => {
                setModelMenuOpen(false);
                setSearchQuery("");
              }}
            >
              <div
                ref={modelMenuRef}
                data-testid="worker-model-switcher-menu"
                data-presentation="sheet"
                role="listbox"
                aria-label="切换模型与执行 CLI"
                onClick={(e) => e.stopPropagation()}
                className="gs-composer-popover gs-surface-elevated flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-[var(--gs-border)] p-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] text-xs"
              >
                <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mb-2.5" />
                <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
                    选择模型与执行 CLI
                  </span>
                  <button
                    type="button"
                    aria-label="关闭模型选择"
                    onClick={() => {
                      setModelMenuOpen(false);
                      setSearchQuery("");
                    }}
                    className="gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gs-text-muted)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
                {modelMenuInner}
              </div>
            </div>
          ) : (
            <div
              ref={modelMenuRef}
              data-testid="worker-model-switcher-menu"
              role="listbox"
              aria-label="切换模型与执行 CLI"
              style={modelMenuStyle}
              className="gs-composer-popover flex flex-col overflow-hidden rounded-2xl border p-1.5 text-xs"
            >
              {modelMenuInner}
            </div>
          ),
          document.body,
        )}

      {effortMenuOpen &&
        typeof document !== "undefined" &&
        createPortal(
          isCompactViewport ? (
            <div
              className="gs-modal-scrim fixed inset-0 z-[90] flex items-end justify-center"
              onClick={() => setEffortMenuOpen(false)}
            >
              <div
                ref={effortMenuRef}
                data-testid="worker-effort-switcher-menu"
                data-presentation="sheet"
                role="listbox"
                aria-label="选择推理强度"
                onClick={(e) => e.stopPropagation()}
                className="gs-composer-popover gs-surface-elevated flex w-full max-h-[70dvh] flex-col gap-1 overflow-y-auto rounded-t-2xl border-t border-[var(--gs-border)] p-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] text-xs"
              >
                <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mb-2" />
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
                    选择推理强度
                  </span>
                  <button
                    type="button"
                    aria-label="关闭推理强度选择"
                    onClick={() => setEffortMenuOpen(false)}
                    className="gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gs-text-muted)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
                {effortMenuInner}
              </div>
            </div>
          ) : (
            <div
              ref={effortMenuRef}
              data-testid="worker-effort-switcher-menu"
              role="listbox"
              aria-label="选择推理强度"
              style={effortMenuStyle}
              className="gs-composer-popover flex flex-col gap-0.5 overflow-y-auto rounded-2xl border p-1.5 text-xs"
            >
              {effortMenuInner}
            </div>
          ),
          document.body,
        )}
    </span>
  );
}
