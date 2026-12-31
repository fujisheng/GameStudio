import { useMemo, useRef, useState } from "react";
import type {
  DispatchStrategy,
  ModelFallbackPolicy,
  ModelPoolConfig,
  ModelPoolEntry,
  ModelRoleTier,
  QuotaPoolCooldown,
} from "@gamestudio/protocol";
import type { DiscoveredProviderInfo, ProviderCatalogSummary } from "../../lib/api";
import {
  DISPATCH_STRATEGY_OPTIONS,
  MODEL_POOL_TEST_SCENARIOS,
  ROLE_TIER_SELECT_OPTIONS,
  computeScenarioPreviewHighlight,
  getEffectiveDispatchStrategy,
  makePoolRowKey,
  removeSelectedModel,
  reorderMatrixRow,
  resetEntryBinaryCapabilities,
  resolveModelRowMeta,
  resolveRowDisplayState,
  restoreRemovedModel,
  setDispatchStrategy,
  setEntryBinaryCapability,
  setEntryRoleTier,
  toggleEntryFreeTierLimited,
  updateMatrixRowEffort,
  updateMatrixRowMeta,
  type ModelPoolTestScenario,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { ActionSheet } from "../ui/ActionSheet";
import { Dialog } from "../ui/Dialog";
import { Menu, type MenuItem } from "../ui/Menu";
import { useIsCompactViewport } from "../ui/Sheet";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { useToast } from "../ui/Toast";
import { DispatchTagSandboxBar } from "./DispatchTagSandboxBar";
import { MatrixCellPopover, type BinaryCapKey } from "./MatrixCellPopover";

export interface CapabilityMatrixPanelProps {
  modelPool: ModelPoolConfig;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  providerSummaries?: ReadonlyArray<ProviderCatalogSummary>;
  modelFallbackPolicy: ModelFallbackPolicy;
  cooldowns?: ReadonlyArray<QuotaPoolCooldown>;
  poolBufferExhaustedKeys?: ReadonlyArray<string>;
  dailyBudgetExceeded?: boolean;
  canManage: boolean;
  highlighted?: boolean;
  sandboxOpen: boolean;
  onChangeModelPool: (nextPool: ModelPoolConfig) => void;
  onOpenPicker: () => void;
  onEnableUpwardBorrow?: () => void;
}

function DragGripGlyph() {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
      <circle cx="2.5" cy="2.5" r="1.15" />
      <circle cx="7.5" cy="2.5" r="1.15" />
      <circle cx="2.5" cy="7" r="1.15" />
      <circle cx="7.5" cy="7" r="1.15" />
      <circle cx="2.5" cy="11.5" r="1.15" />
      <circle cx="7.5" cy="11.5" r="1.15" />
    </svg>
  );
}

interface ActiveCapsPopover {
  providerId: string;
  modelId: string;
  modelLabel: string;
  anchorRect: DOMRect | null;
}

interface RowMenuState {
  entry: ModelPoolEntry;
  modelLabel: string;
  anchorEl: HTMLElement | null;
}

const CONTEXT_OPTIONS = [
  { value: "", label: "自动识别" },
  { value: "64", label: "64K" },
  { value: "128", label: "128K" },
  { value: "200", label: "200K" },
  { value: "400", label: "400K" },
  { value: "1000", label: "1M" },
  { value: "2000", label: "2M" },
];

export function CapabilityMatrixPanel({
  modelPool,
  providers,
  providerSummaries,
  modelFallbackPolicy,
  cooldowns = [],
  poolBufferExhaustedKeys = [],
  dailyBudgetExceeded = false,
  canManage,
  highlighted = false,
  sandboxOpen,
  onChangeModelPool,
  onOpenPicker,
}: CapabilityMatrixPanelProps) {
  const isCompact = useIsCompactViewport();
  const toast = useToast();

  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  const [activeCaps, setActiveCaps] = useState<ActiveCapsPopover | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const rowMenuAnchorRef = useRef<HTMLElement | null>(null);
  const [contextModalEntry, setContextModalEntry] = useState<ModelPoolEntry | null>(null);
  const [effortModalEntry, setEffortModalEntry] = useState<ModelPoolEntry | null>(null);

  const [activeScenarioId, setActiveScenarioId] = useState<string>(
    MODEL_POOL_TEST_SCENARIOS[1]!.id,
  );
  const activeScenario: ModelPoolTestScenario = useMemo(
    () =>
      MODEL_POOL_TEST_SCENARIOS.find((s) => s.id === activeScenarioId) ??
      MODEL_POOL_TEST_SCENARIOS[0]!,
    [activeScenarioId],
  );

  const strategy = getEffectiveDispatchStrategy(modelPool);

  const preview = useMemo(() => {
    if (!sandboxOpen) return null;
    return computeScenarioPreviewHighlight({
      modelPool,
      providers,
      policy: modelFallbackPolicy,
      cooldowns,
      poolBufferExhaustedKeys,
      dailyBudgetExceeded,
      scenario: activeScenario,
    });
  }, [
    sandboxOpen,
    modelPool,
    providers,
    modelFallbackPolicy,
    cooldowns,
    poolBufferExhaustedKeys,
    dailyBudgetExceeded,
    activeScenario,
  ]);

  const activeCooldownKeys = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const c of cooldowns) {
      if (c.cooldownUntil > now) set.add(c.quotaPoolKey);
    }
    return set;
  }, [cooldowns]);

  const modelPoolRef = useRef(modelPool);
  modelPoolRef.current = modelPool;

  const handleStrategyChange = (next: DispatchStrategy) => {
    if (!canManage || next === strategy) return;
    onChangeModelPool(setDispatchStrategy(modelPool, next));
  };

  const handleMoveRow = (fromIdx: number, toIdx: number) => {
    if (!canManage) return;
    if (toIdx < 0 || toIdx >= modelPool.entries.length || fromIdx === toIdx) return;
    onChangeModelPool(reorderMatrixRow(modelPool, fromIdx, toIdx));
  };

  const handleRemoveRow = (entry: ModelPoolEntry, label: string) => {
    const res = removeSelectedModel(modelPool, entry.providerId, entry.modelId);
    if (!res.removedEntry) return;
    onChangeModelPool(res.nextPool);
    toast.show({
      id: `pool-remove-${entry.providerId}-${entry.modelId}`,
      title: `已移出「${label}」`,
      description: "该模型已从全站选择器隐藏",
      tone: "neutral",
      durationMs: 7000,
      action: {
        label: "撤销",
        onClick: () => {
          onChangeModelPool(
            restoreRemovedModel(modelPoolRef.current, res.removedEntry!, res.removedIndex),
          );
        },
      },
    });
  };

  const activeCapsEntry = useMemo(() => {
    if (!activeCaps) return null;
    const key = makePoolRowKey(activeCaps.providerId, activeCaps.modelId);
    return (
      modelPool.entries.find((e) => makePoolRowKey(e.providerId, e.modelId) === key) ?? null
    );
  }, [activeCaps, modelPool.entries]);

  const activeCapsMeta = useMemo(() => {
    if (!activeCapsEntry) return null;
    return resolveModelRowMeta(activeCapsEntry, providers, providerSummaries);
  }, [activeCapsEntry, providers, providerSummaries]);

  const activeCapsDisplay = useMemo(() => {
    if (!activeCapsEntry || !activeCapsMeta) return null;
    return resolveRowDisplayState(
      activeCapsEntry,
      activeCapsMeta.cliCapabilities,
      activeCapsMeta.model,
    );
  }, [activeCapsEntry, activeCapsMeta]);

  const rowMenuItems: MenuItem[] = useMemo(() => {
    if (!rowMenu) return [];
    const { entry, modelLabel } = rowMenu;
    const rowMeta = resolveModelRowMeta(entry, providers, providerSummaries);
    const limited = Boolean(entry.freeTierLimited ?? entry.isFreeTierHint);
    const supportedEfforts = rowMeta.model?.supportedEfforts ?? [];
    const items: MenuItem[] = [];
    if (supportedEfforts.length > 0) {
      items.push({
        id: "effort",
        testId: "pool-row-menu-effort",
        label: `默认推理强度（${entry.defaultEffort || "跟随模型"}）`,
        icon: "sliders",
        disabled: !canManage,
        onSelect: () => {
          setRowMenu(null);
          setEffortModalEntry(entry);
        },
      });
    }
    items.push(
      {
        id: "context",
        label: `上下文上限（${rowMeta.contextLabel || "自动"}）`,
        icon: "layers",
        disabled: !canManage,
        onSelect: () => {
          setRowMenu(null);
          setContextModalEntry(entry);
        },
      },
      {
        id: "free-tier",
        label: limited ? "取消「仅轻量或兜底」标记" : "标记为「免费 / 仅轻量或兜底」",
        icon: "shield",
        disabled: !canManage,
        onSelect: () => {
          setRowMenu(null);
          onChangeModelPool(
            toggleEntryFreeTierLimited(modelPool, entry.providerId, entry.modelId, !limited),
          );
        },
      },
      {
        id: "reset",
        label: "恢复自动探测能力",
        icon: "refresh",
        disabled: !canManage,
        onSelect: () => {
          setRowMenu(null);
          onChangeModelPool(
            resetEntryBinaryCapabilities(
              modelPool,
              entry.providerId,
              entry.modelId,
              rowMeta.model ?? { id: entry.modelId, name: modelLabel },
              rowMeta.cliCapabilities,
            ),
          );
        },
      },
      {
        id: "remove",
        label: "移出模型池",
        icon: "trash",
        tone: "danger",
        dividerBefore: true,
        disabled: !canManage,
        onSelect: () => {
          setRowMenu(null);
          handleRemoveRow(entry, modelLabel);
        },
      },
    );
    return items;
  }, [rowMenu, providers, providerSummaries, canManage, modelPool, onChangeModelPool]);

  const strategyHint =
    DISPATCH_STRATEGY_OPTIONS.find((o) => o.value === strategy)?.description ?? "";

  return (
    <section
      id="settings-capability-matrix-section"
      data-testid="capability-matrix-panel"
      className="gs-pool-card gs-squircle"
      data-highlighted={highlighted ? "true" : "false"}
    >
      {/* 顶部标题与调度策略 */}
      <div className="gs-pool-head">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
              模型池与调度
            </h2>
            <span className="gs-pool-count-pill">
              {modelPool.entries.length} 个模型
            </span>
          </div>
          <p className="text-[11px] text-[var(--gs-text-muted)]">
            {strategyHint}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-[var(--gs-text-muted)] shrink-0">
              调度策略
            </span>
            <div
              role="group"
              aria-label="调度策略"
              data-testid="dispatch-strategy-segmented"
              className="gs-pool-segmented"
            >
              {DISPATCH_STRATEGY_OPTIONS.map((opt) => {
                const active = opt.value === strategy;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`dispatch-strategy-${opt.value}`}
                    data-active={active ? "true" : "false"}
                    aria-pressed={active}
                    disabled={!canManage}
                    onClick={() => handleStrategyChange(opt.value)}
                    className="gs-pool-seg-btn"
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 试测调度沙盒 */}
      {sandboxOpen && (
        <DispatchTagSandboxBar
          activeScenarioId={activeScenarioId}
          simulated429RowKey={preview?.simulated429RowKey ?? null}
          decision={preview?.decision ?? null}
          providers={providers}
          providerSummaries={providerSummaries}
          onSelectScenario={(sc) => setActiveScenarioId(sc.id)}
          onOpenPicker={onOpenPicker}
        />
      )}

      {/* 5 列简洁模型池表格 */}
      <div className="gs-pool-table-wrap">
        <table className="gs-pool-table" data-testid="model-pool-table">
          <thead>
            <tr>
              <th className="gs-pool-th gs-pool-th-rank">优先级</th>
              <th className="gs-pool-th gs-pool-th-model">模型</th>
              <th className="gs-pool-th gs-pool-th-caps">支持能力</th>
              <th className="gs-pool-th gs-pool-th-tier">推荐档位</th>
              <th className="gs-pool-th gs-pool-th-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            {modelPool.entries.map((entry, idx) => {
              const rowKey = makePoolRowKey(entry.providerId, entry.modelId);
              const meta = resolveModelRowMeta(entry, providers, providerSummaries);
              const display = resolveRowDisplayState(
                entry,
                meta.cliCapabilities,
                meta.model,
              );
              const isCooled =
                activeCooldownKeys.has(meta.poolKey) ||
                preview?.simulated429RowKey === rowKey;
              const previewState = preview?.rowStateByKey.get(rowKey);
              const isMediaOnly = display.roleTier === "media_only";
              const isPinned =
                modelPool.pinnedCoordinator &&
                makePoolRowKey(
                  modelPool.pinnedCoordinator.providerId,
                  modelPool.pinnedCoordinator.modelId,
                ) === rowKey;

              const capBadges: Array<{ key: string; label: string; sub?: string; icon: "eye" | "image" | "video" }> = [];
              if (display.supported.vision !== "none") {
                capBadges.push({
                  key: "vision",
                  label: "视觉",
                  sub: display.supported.vision === "native" ? "原生" : "路径",
                  icon: "eye",
                });
              }
              if (display.supported.imageGeneration !== "none") {
                capBadges.push({
                  key: "image_generation",
                  label: "图像生成",
                  sub: display.supported.imageGeneration === "native_model" ? "原生" : "CLI",
                  icon: "image",
                });
              }
              if (display.supported.videoGeneration !== "none") {
                capBadges.push({
                  key: "video_generation",
                  label: "视频生成",
                  sub: display.supported.videoGeneration === "native_model" ? "原生" : "CLI",
                  icon: "video",
                });
              }

              return (
                <tr
                  key={rowKey}
                  data-testid={`pool-row-${entry.providerId}::${entry.modelId}`}
                  data-preview={
                    preview?.simulated429RowKey === rowKey
                      ? "cooled"
                      : previewState?.kind ?? "idle"
                  }
                  data-dragging={draggingIdx === idx ? "true" : "false"}
                  data-drop-target={dropTargetIdx === idx ? "true" : "false"}
                  className="gs-pool-row"
                  draggable={canManage}
                  onDragStart={(ev) => {
                    if (!canManage) return;
                    setDraggingIdx(idx);
                    ev.dataTransfer.effectAllowed = "move";
                    ev.dataTransfer.setData("text/plain", String(idx));
                  }}
                  onDragOver={(ev) => {
                    if (draggingIdx === null || draggingIdx === idx) return;
                    ev.preventDefault();
                    setDropTargetIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (dropTargetIdx === idx) setDropTargetIdx(null);
                  }}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    if (draggingIdx !== null && draggingIdx !== idx) {
                      handleMoveRow(draggingIdx, idx);
                    }
                    setDraggingIdx(null);
                    setDropTargetIdx(null);
                  }}
                  onDragEnd={() => {
                    setDraggingIdx(null);
                    setDropTargetIdx(null);
                  }}
                >
                  {/* 1. 优先级 */}
                  <td className="gs-pool-td gs-pool-td-rank" data-label="优先级">
                    <div className="gs-pool-rank-cell">
                      <span className="gs-pool-drag-grip" aria-hidden="true">
                        <DragGripGlyph />
                      </span>
                      <span className="gs-pool-rank-num">#{idx + 1}</span>
                    </div>
                  </td>

                  {/* 2. 模型 */}
                  <td className="gs-pool-td gs-pool-td-model" data-label="模型">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="gs-pool-model-name truncate">
                          {meta.displayName}
                        </span>
                        {isPinned && (
                          <span className="gs-pool-mini-tag">主管</span>
                        )}
                        {display.freeTierLimited && (
                          <span className="gs-pool-mini-tag">免费受限</span>
                        )}
                        {isCooled && (
                          <span className="gs-pool-mini-tag" data-tone="warning">
                            <StatusDot tone="warning" size={5} />
                            <span>
                              {preview?.simulated429RowKey === rowKey
                                ? "模拟 429"
                                : "冷却中"}
                            </span>
                          </span>
                        )}
                        {previewState?.kind === "primary" && (
                          <span className="gs-pool-hit-pill">命中</span>
                        )}
                        {previewState?.kind === "fallback" && (
                          <span className="gs-pool-mini-tag">
                            顺延 #{previewState.rank}
                          </span>
                        )}
                      </div>
                      <div className="gs-pool-model-meta">
                        <span>{meta.cliShort}</span>
                        {meta.contextLabel && <span>· {meta.contextLabel}</span>}
                        {entry.defaultEffort && <span>· {entry.defaultEffort}</span>}
                        {previewState?.kind === "skipped" && previewState.skipShortLabel && (
                          <span className="text-[var(--gs-text-muted)]">
                            · {previewState.skipShortLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* 3. 支持能力 */}
                  <td className="gs-pool-td gs-pool-td-caps" data-label="支持能力">
                    <button
                      type="button"
                      data-testid={`pool-caps-btn-${entry.providerId}::${entry.modelId}`}
                      disabled={!canManage}
                      onClick={(ev) => {
                        setActiveCaps({
                          providerId: entry.providerId,
                          modelId: entry.modelId,
                          modelLabel: meta.displayName,
                          anchorRect: ev.currentTarget.getBoundingClientRect(),
                        });
                      }}
                      className="gs-pool-caps-trigger"
                      aria-label={`编辑 ${meta.displayName} 支持能力`}
                    >
                      {capBadges.length > 0 ? (
                        capBadges.map((b) => (
                          <span key={b.key} className="gs-pool-cap-badge">
                            <StudioIcon name={b.icon} size="xs" />
                            <span>{b.label}</span>
                            {b.sub && (
                              <span className="gs-pool-cap-sub">{b.sub}</span>
                            )}
                          </span>
                        ))
                      ) : (
                        <span className="gs-pool-cap-text-only">文本 · 代码</span>
                      )}
                    </button>
                  </td>

                  {/* 4. 推荐档位 */}
                  <td className="gs-pool-td gs-pool-td-tier" data-label="推荐档位">
                    {isMediaOnly ? (
                      <span
                        data-testid={`pool-tier-media-only-${entry.providerId}::${entry.modelId}`}
                        className="gs-pool-media-only-badge"
                      >
                        专用媒体
                      </span>
                    ) : (
                      <StudioSelect
                        testId={`pool-tier-select-${entry.providerId}::${entry.modelId}`}
                        ariaLabel={`${meta.displayName} 推荐档位`}
                        size="sm"
                        value={display.roleTier}
                        disabled={!canManage}
                        options={ROLE_TIER_SELECT_OPTIONS.map((o) => ({
                          value: o.value,
                          label: o.label,
                          hint: o.hint,
                        }))}
                        onChange={(val) => {
                          onChangeModelPool(
                            setEntryRoleTier(
                              modelPool,
                              entry.providerId,
                              entry.modelId,
                              val as ModelRoleTier,
                              meta.cliCapabilities,
                            ),
                          );
                        }}
                        className="w-[96px]"
                      />
                    )}
                  </td>

                  {/* 5. 操作 */}
                  <td className="gs-pool-td gs-pool-td-actions" data-label="操作">
                    <div className="gs-pool-actions-cell">
                      <button
                        type="button"
                        aria-label={`上移 ${meta.displayName}`}
                        data-testid={`pool-move-up-${entry.providerId}::${entry.modelId}`}
                        disabled={!canManage || idx === 0}
                        onClick={() => handleMoveRow(idx, idx - 1)}
                        className="gs-pool-icon-btn"
                      >
                        <StudioIcon name="arrow-up" size="xs" />
                      </button>
                      <button
                        type="button"
                        aria-label={`下移 ${meta.displayName}`}
                        data-testid={`pool-move-down-${entry.providerId}::${entry.modelId}`}
                        disabled={!canManage || idx === modelPool.entries.length - 1}
                        onClick={() => handleMoveRow(idx, idx + 1)}
                        className="gs-pool-icon-btn"
                      >
                        <StudioIcon name="arrow-down" size="xs" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${meta.displayName} 更多操作`}
                        data-testid={`pool-row-menu-${entry.providerId}::${entry.modelId}`}
                        disabled={!canManage}
                        onClick={(ev) => {
                          rowMenuAnchorRef.current = ev.currentTarget;
                          setRowMenu({
                            entry,
                            modelLabel: meta.displayName,
                            anchorEl: ev.currentTarget,
                          });
                        }}
                        className="gs-pool-icon-btn"
                      >
                        <StudioIcon name="more-horizontal" size="xs" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 支持能力二元纠偏弹层 */}
      {activeCaps && activeCapsEntry && activeCapsDisplay && (
        <MatrixCellPopover
          open={Boolean(activeCaps)}
          anchorRect={activeCaps.anchorRect}
          modelLabel={activeCaps.modelLabel}
          supported={activeCapsDisplay.supported}
          hasOverride={Boolean(
            activeCapsEntry.capabilities &&
              Object.keys(activeCapsEntry.capabilities).length > 0,
          )}
          disabled={!canManage}
          onToggleCap={(capKey: BinaryCapKey, nextEnabled: boolean) => {
            onChangeModelPool(
              setEntryBinaryCapability(
                modelPool,
                activeCapsEntry.providerId,
                activeCapsEntry.modelId,
                capKey,
                nextEnabled,
                activeCapsMeta?.cliCapabilities ?? [],
              ),
            );
          }}
          onResetAuto={() => {
            onChangeModelPool(
              resetEntryBinaryCapabilities(
                modelPool,
                activeCapsEntry.providerId,
                activeCapsEntry.modelId,
                activeCapsMeta?.model ?? {
                  id: activeCapsEntry.modelId,
                  name: activeCaps.modelLabel,
                },
                activeCapsMeta?.cliCapabilities ?? [],
              ),
            );
          }}
          onClose={() => setActiveCaps(null)}
        />
      )}

      {/* 行操作菜单（桌面 Menu + 紧凑视口 ActionSheet 由 Menu 内部统一处理） */}
      {rowMenu && (
        isCompact ? (
          <ActionSheet
            open={Boolean(rowMenu)}
            onClose={() => setRowMenu(null)}
            title={rowMenu.modelLabel}
            items={rowMenuItems.map((item) => ({
              id: item.id,
              label: item.label,
              tone: item.tone,
              disabled: item.disabled,
              onSelect: item.onSelect,
            }))}
          />
        ) : (
          <Menu
            open={Boolean(rowMenu)}
            anchorRef={rowMenuAnchorRef}
            onClose={() => setRowMenu(null)}
            items={rowMenuItems}
          />
        )
      )}

      {/* 上下文上限弹窗 */}
      {contextModalEntry && (
        <Dialog
          open={Boolean(contextModalEntry)}
          size="sm"
          title="编辑上下文上限"
          description={contextModalEntry.modelId}
          onClose={() => setContextModalEntry(null)}
        >
          <div className="space-y-3 py-1">
            <StudioSelect
              ariaLabel="上下文窗口上限"
              value={
                contextModalEntry.meta?.contextWindowK
                  ? String(contextModalEntry.meta.contextWindowK)
                  : ""
              }
              options={CONTEXT_OPTIONS}
              onChange={(raw) => {
                const parsed = raw ? Number.parseInt(raw, 10) : null;
                onChangeModelPool(
                  updateMatrixRowMeta(
                    modelPool,
                    contextModalEntry.providerId,
                    contextModalEntry.modelId,
                    {
                      ...(contextModalEntry.meta ?? {}),
                      contextWindowK:
                        parsed && Number.isFinite(parsed) ? parsed : null,
                    },
                  ),
                );
                setContextModalEntry(null);
              }}
              className="w-full"
            />
          </div>
        </Dialog>
      )}

      {/* 默认推理强度弹窗 */}
      {effortModalEntry && (() => {
        const rm = resolveModelRowMeta(effortModalEntry, providers, providerSummaries);
        const options = [
          { value: "", label: "跟随模型默认" },
          ...(rm.model?.supportedEfforts ?? []).map((opt) => ({
            value: opt.value,
            label: opt.name || opt.value,
          })),
        ];
        return (
          <Dialog
            open={Boolean(effortModalEntry)}
            testId="pool-effort-dialog"
            size="sm"
            title="默认推理强度"
            description={rm.displayName}
            onClose={() => setEffortModalEntry(null)}
          >
            <div className="space-y-3 py-1">
              <StudioSelect
                testId="pool-effort-select"
                ariaLabel="默认推理强度"
                value={effortModalEntry.defaultEffort ?? ""}
                options={options}
                onChange={(val) => {
                  onChangeModelPool(
                    updateMatrixRowEffort(
                      modelPool,
                      effortModalEntry.providerId,
                      effortModalEntry.modelId,
                      val || null,
                    ),
                  );
                  setEffortModalEntry(null);
                }}
                className="w-full"
              />
            </div>
          </Dialog>
        );
      })()}
    </section>
  );
}
