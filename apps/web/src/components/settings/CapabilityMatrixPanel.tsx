import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ModelCapabilityId,
  ModelFallbackPolicy,
  ModelPoolConfig,
  ModelPoolEntry,
  QuotaPoolCooldown,
  TaskDifficulty,
} from "@gamestudio/protocol";
import type { DiscoveredProviderInfo, ProviderCatalogSummary } from "../../lib/api";
import {
  addCustomColumn,
  computeMatrixPreviewHighlight,
  evaluateMatrixCellTransportStatus,
  formatDifficultyLong,
  formatDifficultyShort,
  getMatrixColumns,
  makePoolRowKey,
  pinPreferredFamily,
  removeCustomColumn,
  removeSelectedModel,
  reorderMatrixRow,
  resetMatrixRow,
  resolveModelRowMeta,
  restoreRemovedModel,
  setMatrixCell,
  updateMatrixRowEffort,
  updateMatrixRowMeta,
  type MatrixColumnMeta,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { Dialog } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { StatusDot } from "../ui/StatusDot";
import { Menu, type MenuItem } from "../ui/Menu";
import { ActionSheet } from "../ui/ActionSheet";
import { useIsCompactViewport } from "../ui/Sheet";
import { useToast } from "../ui/Toast";
import { DispatchTagSandboxBar } from "./DispatchTagSandboxBar";
import { MatrixCellPopover } from "./MatrixCellPopover";
import { SettingsSwitch } from "./SettingsControls";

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

interface ActivePopoverState {
  rowKey: string;
  providerId: string;
  modelId: string;
  modelLabel: string;
  columnId: string;
  columnLabel: string;
  value: TaskDifficulty | null;
  anchorRect: DOMRect | null;
}

interface RowMenuState {
  entry: ModelPoolEntry;
  modelLabel: string;
  anchorEl: HTMLElement | null;
}

interface RemovedUndoState {
  entry: ModelPoolEntry;
  index: number;
  label: string;
}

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
  onEnableUpwardBorrow,
}: CapabilityMatrixPanelProps) {
  const isCompact = useIsCompactViewport();
  const toast = useToast();

  const [addingColumn, setAddingColumn] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColError, setNewColError] = useState<string | null>(null);
  const colInputRef = useRef<HTMLInputElement | null>(null);

  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  const [activePopover, setActivePopover] = useState<ActivePopoverState | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const rowMenuAnchorRef = useRef<HTMLElement | null>(null);
  const [metaModalEntry, setMetaModalEntry] = useState<ModelPoolEntry | null>(null);
  const [effortModalEntry, setEffortModalEntry] = useState<ModelPoolEntry | null>(null);
  const [undoBanner, setUndoBanner] = useState<RemovedUndoState | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 试测选模状态
  const [sandboxTags, setSandboxTags] = useState<ModelCapabilityId[]>(["coding"]);
  const [sandboxDifficulty, setSandboxDifficulty] = useState<TaskDifficulty>("medium");
  const [sandboxImages, setSandboxImages] = useState(false);
  const [sandboxCoolPrimary, setSandboxCoolPrimary] = useState(false);

  const columns = useMemo(() => getMatrixColumns(modelPool), [modelPool]);

  // 清理已删除列的试测标签
  useEffect(() => {
    const validIds = new Set(columns.map((c) => c.id));
    setSandboxTags((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [columns]);

  useEffect(() => {
    if (addingColumn) {
      window.setTimeout(() => colInputRef.current?.focus({ preventScroll: true }), 16);
    }
  }, [addingColumn]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const preview = useMemo(() => {
    if (!sandboxOpen) return null;
    return computeMatrixPreviewHighlight({
      modelPool,
      providers,
      policy: modelFallbackPolicy,
      cooldowns,
      poolBufferExhaustedKeys,
      dailyBudgetExceeded,
      requiredTags: sandboxTags,
      difficulty: sandboxDifficulty,
      hasImages: sandboxImages,
      coolPrimaryPool: sandboxCoolPrimary,
    });
  }, [
    sandboxOpen,
    modelPool,
    providers,
    modelFallbackPolicy,
    cooldowns,
    poolBufferExhaustedKeys,
    dailyBudgetExceeded,
    sandboxTags,
    sandboxDifficulty,
    sandboxImages,
    sandboxCoolPrimary,
  ]);

  const activeCooldownKeys = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const c of cooldowns) {
      if (c.cooldownUntil > now) set.add(c.quotaPoolKey);
    }
    return set;
  }, [cooldowns]);

  const hasGeminiNotFirst = useMemo(() => {
    if (modelPool.entries.length <= 1) return false;
    const firstIsGemini = /gemini/i.test(modelPool.entries[0]!.modelId);
    const anyOtherGemini = modelPool.entries
      .slice(1)
      .some((e) => /gemini/i.test(e.modelId));
    return !firstIsGemini && anyOtherGemini;
  }, [modelPool.entries]);

  const handleConfirmAddColumn = () => {
    const res = addCustomColumn(modelPool, newColName);
    if (!res.ok) {
      setNewColError(res.error);
      return;
    }
    onChangeModelPool(res.nextPool);
    setNewColName("");
    setNewColError(null);
    setAddingColumn(false);
  };

  const handleUndoRemove = (state: RemovedUndoState) => {
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoBanner(null);
    onChangeModelPool(restoreRemovedModel(modelPool, state.entry, state.index));
  };

  const modelPoolRef = useRef(modelPool);
  modelPoolRef.current = modelPool;

  const handleRemoveRow = (entry: ModelPoolEntry, label: string) => {
    const res = removeSelectedModel(modelPool, entry.providerId, entry.modelId);
    if (!res.removedEntry) return;
    const removedState: RemovedUndoState = {
      entry: res.removedEntry,
      index: res.removedIndex,
      label,
    };
    onChangeModelPool(res.nextPool);
    setUndoBanner(removedState);
    if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => {
      setUndoBanner(null);
      undoTimerRef.current = null;
    }, 7000);
    toast.show({
      id: `matrix-remove-${entry.providerId}-${entry.modelId}`,
      title: `已移出「${label}」`,
      description: "该模型已从全站选择器隐藏",
      tone: "neutral",
      durationMs: 7000,
      action: {
        label: "撤销",
        onClick: () => {
          setUndoBanner(null);
          if (undoTimerRef.current !== null) {
            clearTimeout(undoTimerRef.current);
            undoTimerRef.current = null;
          }
          onChangeModelPool(
            restoreRemovedModel(modelPoolRef.current, removedState.entry, removedState.index),
          );
        },
      },
    });
  };

  const openCellEditor = (
    el: HTMLElement,
    entry: ModelPoolEntry,
    modelLabel: string,
    col: MatrixColumnMeta,
  ) => {
    if (!canManage) return;
    const rowKey = makePoolRowKey(entry.providerId, entry.modelId);
    setActivePopover((prev) => {
      if (prev && prev.rowKey === rowKey && prev.columnId === col.id) {
        return null;
      }
      return {
        rowKey,
        providerId: entry.providerId,
        modelId: entry.modelId,
        modelLabel,
        columnId: col.id,
        columnLabel: col.label,
        value: entry.cells[col.id] ?? null,
        anchorRect: el.getBoundingClientRect(),
      };
    });
  };

  const buildRowMenuItems = (entry: ModelPoolEntry, modelLabel: string): MenuItem[] => {
    const meta = resolveModelRowMeta(entry, providers, providerSummaries);
    const hasEfforts = (meta.model?.supportedEfforts?.length ?? 0) > 0;
    return [
      {
        id: "effort",
        label: "默认推理强度",
        description: entry.defaultEffort || "跟随任务难度",
        icon: "sliders",
        disabled: !canManage || !hasEfforts,
        testId: "matrix-row-menu-effort",
        onSelect: () => setEffortModalEntry(entry),
      },
      {
        id: "meta",
        label: "技术属性",
        description: "工具 / 长文本 / 轻量",
        icon: "cpu",
        disabled: !canManage,
        testId: "matrix-row-menu-meta",
        onSelect: () => setMetaModalEntry(entry),
      },
      {
        id: "reset",
        label: "恢复默认能力",
        icon: "retry",
        disabled: !canManage,
        testId: "matrix-row-menu-reset",
        onSelect: () => {
          const fallbackModel = meta.model ?? {
            id: entry.modelId,
            name: meta.displayName,
            displayName: meta.displayName,
          };
          onChangeModelPool(
            resetMatrixRow(
              modelPool,
              entry.providerId,
              entry.modelId,
              fallbackModel,
              meta.cliCapabilities,
            ),
          );
        },
      },
      {
        id: "remove",
        label: "移出矩阵",
        icon: "trash",
        tone: "danger",
        dividerBefore: true,
        disabled: !canManage,
        testId: "matrix-row-menu-remove",
        onSelect: () => handleRemoveRow(entry, modelLabel),
      },
    ];
  };

  const activeMetaEntry = useMemo(() => {
    if (!metaModalEntry) return null;
    const key = makePoolRowKey(metaModalEntry.providerId, metaModalEntry.modelId);
    return (
      modelPool.entries.find(
        (e) => makePoolRowKey(e.providerId, e.modelId) === key,
      ) ?? null
    );
  }, [metaModalEntry, modelPool.entries]);

  const activeEffortEntry = useMemo(() => {
    if (!effortModalEntry) return null;
    const key = makePoolRowKey(effortModalEntry.providerId, effortModalEntry.modelId);
    return (
      modelPool.entries.find(
        (e) => makePoolRowKey(e.providerId, e.modelId) === key,
      ) ?? null
    );
  }, [effortModalEntry, modelPool.entries]);

  const rowMenuItems = useMemo(
    () => (rowMenu ? buildRowMenuItems(rowMenu.entry, rowMenu.modelLabel) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowMenu, modelPool, providers, providerSummaries, canManage],
  );

  const renderUndoBanner = () =>
    undoBanner ? (
      <div
        data-testid="matrix-undo-banner"
        className="flex items-center justify-between gap-3 px-4 py-2 border-t border-[var(--border,var(--gs-hairline))] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[12px]"
      >
        <span className="text-[var(--gs-text-secondary)] truncate">
          已移出「{undoBanner.label}」，该模型已从全站选择器隐藏
        </span>
        <button
          type="button"
          data-testid="matrix-undo-button"
          onClick={() => handleUndoRemove(undoBanner)}
          className="inline-flex items-center gap-1 font-medium text-[var(--gs-accent-text)] shrink-0 hover:underline underline-offset-2"
        >
          <StudioIcon name="undo" size="xs" />
          <span>撤销</span>
        </button>
      </div>
    ) : null;

  const toolbar = (
    <div className="gs-matrix-toolbar">
      <div className="gs-matrix-toolbar-title">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
          能力矩阵
        </h2>
        <span
          data-testid="matrix-selected-count"
          className="text-[11px] font-normal tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          {modelPool.entries.length} 个模型
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {hasGeminiNotFirst && canManage && (
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="pin"
            testId="matrix-pin-gemini"
            title="偏好 Gemini 置顶"
            aria-label="偏好 Gemini 置顶"
            onClick={() => onChangeModelPool(pinPreferredFamily(modelPool, "gemini"))}
          >
            置顶
          </Button>
        )}

        {addingColumn ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmAddColumn();
            }}
          >
            <input
              ref={colInputRef}
              type="text"
              value={newColName}
              maxLength={16}
              data-testid="matrix-new-column-input"
              placeholder="如 3D / 音频"
              onChange={(e) => {
                setNewColName(e.target.value);
                if (newColError) setNewColError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setAddingColumn(false);
                  setNewColName("");
                  setNewColError(null);
                }
              }}
              className="gs-input h-[26px] w-28 rounded-md px-2 text-base sm:text-[12px]"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              testId="matrix-new-column-submit"
            >
              添加
            </Button>
            <button
              type="button"
              onClick={() => {
                setAddingColumn(false);
                setNewColName("");
                setNewColError(null);
              }}
              className="gs-matrix-action-btn"
              aria-label="取消新增能力列"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </form>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="plus"
            disabled={!canManage || (modelPool.customTags?.length ?? 0) >= 16}
            testId="matrix-add-column-btn"
            onClick={() => {
              setNewColError(null);
              setAddingColumn(true);
            }}
          >
            新增能力
          </Button>
        )}
      </div>
      {newColError && (
        <div
          data-testid="matrix-new-column-error"
          className="w-full text-[11px] text-[var(--gs-danger)]"
        >
          {newColError}
        </div>
      )}
    </div>
  );

  const sandboxBarNode = sandboxOpen ? (
    <DispatchTagSandboxBar
      columns={columns}
      selectedTags={sandboxTags}
      difficulty={sandboxDifficulty}
      hasImages={sandboxImages}
      coolPrimaryPool={sandboxCoolPrimary}
      baselinePrimaryPoolKey={preview?.baselinePrimaryPoolKey ?? null}
      decision={preview?.decision ?? null}
      providers={providers}
      providerSummaries={providerSummaries}
      onToggleTag={(colId) =>
        setSandboxTags((prev) =>
          prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId],
        )
      }
      onChangeDifficulty={setSandboxDifficulty}
      onToggleImages={() => setSandboxImages((prev) => !prev)}
      onToggleCoolPrimary={() => setSandboxCoolPrimary((prev) => !prev)}
      onOpenPicker={onOpenPicker}
      onEnableUpwardBorrow={onEnableUpwardBorrow}
    />
  ) : null;

  const renderCellButton = (
    entry: ModelPoolEntry,
    modelLabel: string,
    col: MatrixColumnMeta,
    meta: ReturnType<typeof resolveModelRowMeta>,
  ) => {
    const val = entry.cells[col.id] ?? null;
    const rowKey = makePoolRowKey(entry.providerId, entry.modelId);
    const isOpen =
      activePopover?.rowKey === rowKey && activePopover.columnId === col.id;
    const transport = evaluateMatrixCellTransportStatus({
      entry,
      columnId: col.id,
      cliCapabilities: meta.cliCapabilities,
      model: meta.model,
    });
    const tierAttr = val ?? "none";

    return (
      <div className="gs-matrix-cell-wrap">
        <button
          type="button"
          disabled={!canManage}
          data-testid={`matrix-cell-${entry.providerId}::${entry.modelId}::${col.id}`}
          data-tier={tierAttr}
          data-open={isOpen ? "true" : "false"}
          aria-label={`${modelLabel} · ${col.label}：${formatDifficultyLong(val)}`}
          title={
            transport.title ||
            `${col.label}：${formatDifficultyLong(val)}${canManage ? "（点击切换）" : ""}`
          }
          onClick={(e) => openCellEditor(e.currentTarget, entry, modelLabel, col)}
          className={`gs-matrix-cell-btn ${isOpen ? "" : "!border-0 !shadow-none"}`}
        >
          <span>{formatDifficultyShort(val)}</span>
          {transport.kind === "cli_tool" && transport.badgeLabel && (
            <span className="gs-matrix-cell-tool-flag">{transport.badgeLabel}</span>
          )}
        </button>
        {transport.kind === "warning" && (
          <span
            aria-label={transport.title}
            title={transport.title}
            className="gs-matrix-cell-warn-dot"
          />
        )}
      </div>
    );
  };

  return (
    <section
      id="settings-capability-matrix-section"
      data-testid="settings-capability-matrix-card"
      className={isCompact ? "space-y-3" : "gs-matrix-card gs-squircle"}
      data-highlighted={highlighted ? "true" : "false"}
    >
      {isCompact ? (
        <>
          <div className="gs-matrix-card gs-squircle">
            {toolbar}
            {sandboxBarNode}
            {renderUndoBanner()}
          </div>

          <div className="gs-matrix-mobile-list" data-testid="matrix-mobile-list">
            {modelPool.entries.map((entry, idx) => {
              const rowKey = makePoolRowKey(entry.providerId, entry.modelId);
              const meta = resolveModelRowMeta(entry, providers, providerSummaries);
              const rowPrev = preview?.rowStateByKey.get(rowKey);
              const isCooled = activeCooldownKeys.has(meta.poolKey);

              return (
                <article
                  key={rowKey}
                  data-testid={`matrix-mobile-card-${entry.providerId}::${entry.modelId}`}
                  data-preview={
                    rowPrev && rowPrev.kind !== "idle" ? rowPrev.kind : undefined
                  }
                  className="gs-matrix-mobile-card"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="gs-matrix-rank-num">#{idx + 1}</span>
                        <StatusDot
                          tone={!meta.available ? "neutral" : isCooled ? "warning" : "success"}
                          size={6}
                        />
                        <span className="gs-matrix-model-name truncate">
                          {meta.displayName}
                        </span>
                        {rowPrev?.kind === "primary" && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums text-[var(--brand,var(--gs-accent-text))]">
                            <StatusDot tone="accent" size={6} />
                            <span>#1 首选</span>
                          </span>
                        )}
                        {rowPrev?.kind === "fallback" && (
                          <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]">
                            #{rowPrev.rank} 回退
                          </span>
                        )}
                      </div>
                      <div className="gs-matrix-model-meta pl-6">
                        <span>{meta.cliShort}</span>
                        {meta.contextLabel && <span>· {meta.contextLabel}</span>}
                        {entry.isFreeTierHint && <span>· 免费</span>}
                        {isCooled && (
                          <span className="inline-flex items-center gap-1 text-[var(--warning,var(--gs-warning))]">
                            <span aria-hidden="true" className="text-[var(--muted-foreground,var(--gs-text-muted))]">·</span>
                            <StatusDot tone="warning" size={6} />
                            <span>冷却中</span>
                          </span>
                        )}
                        {rowPrev?.kind === "skipped" && rowPrev.skipShortLabel && (
                          <span className="inline-flex items-center gap-1 text-[var(--warning,var(--gs-warning))]" data-kind="skipped">
                            <span aria-hidden="true" className="text-[var(--muted-foreground,var(--gs-text-muted))]">·</span>
                            <StatusDot tone="warning" size={6} />
                            <span>{rowPrev.skipShortLabel}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center shrink-0">
                      <button
                        type="button"
                        disabled={!canManage || idx === 0}
                        aria-label={`上移 ${meta.displayName}`}
                        data-testid={`matrix-move-up-${idx}`}
                        onClick={() =>
                          onChangeModelPool(reorderMatrixRow(modelPool, idx, idx - 1))
                        }
                        className="gs-matrix-mobile-action"
                      >
                        <StudioIcon name="arrow-up" size="xs" />
                      </button>
                      <button
                        type="button"
                        disabled={!canManage || idx === modelPool.entries.length - 1}
                        aria-label={`下移 ${meta.displayName}`}
                        data-testid={`matrix-move-down-${idx}`}
                        onClick={() =>
                          onChangeModelPool(reorderMatrixRow(modelPool, idx, idx + 1))
                        }
                        className="gs-matrix-mobile-action"
                      >
                        <StudioIcon name="arrow-down" size="xs" />
                      </button>
                      <button
                        type="button"
                        aria-label={`更多操作：${meta.displayName}`}
                        data-testid={`matrix-row-more-${idx}`}
                        onClick={(e) => {
                          rowMenuAnchorRef.current = e.currentTarget;
                          setRowMenu({
                            entry,
                            modelLabel: meta.displayName,
                            anchorEl: e.currentTarget,
                          });
                        }}
                        className="gs-matrix-mobile-action"
                      >
                        <StudioIcon name="more-horizontal" size="xs" />
                      </button>
                    </div>
                  </div>

                  <div className="gs-matrix-mobile-grid">
                    {columns.map((col) => {
                      const val = entry.cells[col.id] ?? null;
                      return (
                        <button
                          key={col.id}
                          type="button"
                          disabled={!canManage}
                          data-testid={`matrix-cell-${entry.providerId}::${entry.modelId}::${col.id}`}
                          data-tier={val ?? "none"}
                          onClick={(e) =>
                            openCellEditor(e.currentTarget, entry, meta.displayName, col)
                          }
                          className="gs-matrix-mobile-tile !border-0"
                        >
                          <span className="text-[11px] text-[var(--gs-text-muted)] truncate w-full">
                            {col.label}
                          </span>
                          <span
                            className={`text-[12px] font-semibold leading-none ${
                              val === "high"
                                ? "text-[var(--gs-accent-text)]"
                                : val === "medium"
                                  ? "text-[var(--gs-text-strong)]"
                                  : val === "low"
                                    ? "text-[var(--gs-text-secondary)]"
                                    : "text-[var(--gs-text-subtle)]"
                            }`}
                          >
                            {formatDifficultyShort(val)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {toolbar}
          {sandboxBarNode}

          <div className="gs-matrix-scroll">
            <table className="gs-matrix-table" data-testid="matrix-desktop-table">
              <thead>
                <tr>
                  <th className="gs-matrix-th gs-matrix-th-rank">顺序</th>
                  <th className="gs-matrix-th gs-matrix-th-model">模型</th>
                  {columns.map((col) => (
                    <th
                      key={col.id}
                      className="gs-matrix-th gs-matrix-th-cap"
                      title={col.description}
                    >
                      <span className="inline-flex items-center justify-center">
                        <span>{col.label}</span>
                        {!col.isCore && canManage && (
                          <button
                            type="button"
                            data-testid={`matrix-delete-col-${col.id}`}
                            aria-label={`删除自定义列 ${col.label}`}
                            title={`删除列「${col.label}」并同步清理单元格`}
                            onClick={() =>
                              onChangeModelPool(removeCustomColumn(modelPool, col.id))
                            }
                            className="gs-matrix-col-remove"
                          >
                            <StudioIcon name="close" size="xs" />
                          </button>
                        )}
                      </span>
                    </th>
                  ))}
                  <th className="gs-matrix-th gs-matrix-th-actions">操作</th>
                </tr>
              </thead>

              <tbody>
                {modelPool.entries.map((entry, idx) => {
                  const rowKey = makePoolRowKey(entry.providerId, entry.modelId);
                  const meta = resolveModelRowMeta(entry, providers, providerSummaries);
                  const rowPrev = preview?.rowStateByKey.get(rowKey);
                  const isCooled = activeCooldownKeys.has(meta.poolKey);

                  return (
                    <tr
                      key={rowKey}
                      data-testid={`matrix-row-${entry.providerId}::${entry.modelId}`}
                      data-row-index={idx}
                      data-dragging={draggingIdx === idx ? "true" : undefined}
                      data-drop-target={
                        dropTargetIdx === idx && draggingIdx !== null && draggingIdx !== idx
                          ? "true"
                          : undefined
                      }
                      data-preview={
                        rowPrev && rowPrev.kind !== "idle" ? rowPrev.kind : undefined
                      }
                      draggable={canManage}
                      onDragStart={(e) => {
                        if (!canManage) return;
                        setDraggingIdx(idx);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(idx));
                      }}
                      onDragOver={(e) => {
                        if (draggingIdx === null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dropTargetIdx !== idx) setDropTargetIdx(idx);
                      }}
                      onDragLeave={() => {
                        if (dropTargetIdx === idx) setDropTargetIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromRaw = draggingIdx ?? Number(e.dataTransfer.getData("text/plain"));
                        if (Number.isInteger(fromRaw) && fromRaw !== idx) {
                          onChangeModelPool(reorderMatrixRow(modelPool, fromRaw, idx));
                        }
                        setDraggingIdx(null);
                        setDropTargetIdx(null);
                      }}
                      onDragEnd={() => {
                        setDraggingIdx(null);
                        setDropTargetIdx(null);
                      }}
                      className="gs-matrix-row"
                    >
                      <td className="gs-matrix-td-rank">
                        <div className="gs-matrix-rank-wrap">
                          <span
                            className="gs-matrix-drag-grip"
                            title={canManage ? "拖拽调整偏好顺位" : undefined}
                          >
                            <DragGripGlyph />
                          </span>
                          <span className="gs-matrix-rank-num">#{idx + 1}</span>
                        </div>
                      </td>

                      <td className="gs-matrix-td-model">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="inline-flex shrink-0 items-center"
                              title={
                                !meta.available
                                  ? "CLI 离线"
                                  : isCooled
                                    ? "额度池冷却中"
                                    : "CLI 可用"
                              }
                            >
                              <StatusDot
                                tone={!meta.available ? "neutral" : isCooled ? "warning" : "success"}
                                size={6}
                              />
                            </span>
                            <span className="gs-matrix-model-name truncate">
                              {meta.displayName}
                            </span>
                            {rowPrev?.kind === "primary" && (
                              <span
                                data-testid={`matrix-row-preview-badge-${idx}`}
                                data-kind="primary"
                                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums text-[var(--brand,var(--gs-accent-text))]"
                              >
                                <StatusDot tone="accent" size={6} />
                                <span>#1 首选</span>
                              </span>
                            )}
                            {rowPrev?.kind === "fallback" && (
                              <span
                                data-testid={`matrix-row-preview-badge-${idx}`}
                                data-kind="fallback"
                                className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]"
                              >
                                #{rowPrev.rank} 回退
                              </span>
                            )}
                          </div>
                          <div className="gs-matrix-model-meta pl-3">
                            <span>{meta.cliShort}</span>
                            {meta.contextLabel && <span>· {meta.contextLabel}</span>}
                            {meta.meta.fastLowCost && <span>· 轻量</span>}
                            {entry.isFreeTierHint && <span>· 免费</span>}
                            {isCooled && (
                              <span className="inline-flex items-center gap-1 text-[var(--warning,var(--gs-warning))]">
                                <span aria-hidden="true" className="text-[var(--muted-foreground,var(--gs-text-muted))]">·</span>
                                <StatusDot tone="warning" size={6} />
                                <span>冷却中</span>
                              </span>
                            )}
                            {rowPrev?.kind === "skipped" && rowPrev.skipShortLabel && (
                              <span
                                title={rowPrev.skipDetail}
                                data-kind="skipped"
                                className="inline-flex items-center gap-1 text-[var(--warning,var(--gs-warning))]"
                              >
                                <span aria-hidden="true" className="text-[var(--muted-foreground,var(--gs-text-muted))]">·</span>
                                <StatusDot tone="warning" size={6} />
                                <span>{rowPrev.skipShortLabel}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {columns.map((col) => (
                        <td key={col.id} className="gs-matrix-td-cell">
                          {renderCellButton(entry, meta.displayName, col, meta)}
                        </td>
                      ))}

                      <td className="gs-matrix-td-actions">
                        <div className="gs-matrix-row-actions">
                          <button
                            type="button"
                            disabled={!canManage || idx === 0}
                            aria-label={`上移 ${meta.displayName}`}
                            data-testid={`matrix-move-up-${idx}`}
                            onClick={() =>
                              onChangeModelPool(reorderMatrixRow(modelPool, idx, idx - 1))
                            }
                            className="gs-matrix-action-btn"
                            title="上移"
                          >
                            <StudioIcon name="arrow-up" size="xs" />
                          </button>
                          <button
                            type="button"
                            disabled={!canManage || idx === modelPool.entries.length - 1}
                            aria-label={`下移 ${meta.displayName}`}
                            data-testid={`matrix-move-down-${idx}`}
                            onClick={() =>
                              onChangeModelPool(reorderMatrixRow(modelPool, idx, idx + 1))
                            }
                            className="gs-matrix-action-btn"
                            title="下移"
                          >
                            <StudioIcon name="arrow-down" size="xs" />
                          </button>
                          <button
                            type="button"
                            aria-label={`更多操作：${meta.displayName}`}
                            data-testid={`matrix-row-more-${idx}`}
                            onClick={(e) => {
                              rowMenuAnchorRef.current = e.currentTarget;
                              setRowMenu({
                                entry,
                                modelLabel: meta.displayName,
                                anchorEl: e.currentTarget,
                              });
                            }}
                            className="gs-matrix-action-btn"
                            title="更多操作"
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

          {renderUndoBanner()}
        </>
      )}

      {/* 单元格 4 项轻量选择器 / 移动端 ActionSheet */}
      <MatrixCellPopover
        open={Boolean(activePopover)}
        anchorRect={activePopover?.anchorRect ?? null}
        modelLabel={activePopover?.modelLabel ?? ""}
        columnLabel={activePopover?.columnLabel ?? ""}
        value={activePopover?.value ?? null}
        disabled={!canManage}
        onSelect={(nextDiff) => {
          if (!activePopover) return;
          onChangeModelPool(
            setMatrixCell(
              modelPool,
              activePopover.providerId,
              activePopover.modelId,
              activePopover.columnId,
              nextDiff,
            ),
          );
        }}
        onClose={() => setActivePopover(null)}
      />

      {/* 行尾 ⋯ 菜单（桌面 Menu / 移动端 ActionSheet） */}
      {isCompact ? (
        <ActionSheet
          open={Boolean(rowMenu)}
          title={rowMenu?.modelLabel ?? "模型操作"}
          items={rowMenuItems}
          onClose={() => setRowMenu(null)}
          testId="matrix-row-menu"
        />
      ) : (
        <Menu
          open={Boolean(rowMenu)}
          items={rowMenuItems}
          anchorRef={rowMenuAnchorRef}
          align="end"
          ariaLabel={rowMenu?.modelLabel ?? "模型操作"}
          testId="matrix-row-menu"
          onClose={() => setRowMenu(null)}
        />
      )}

      {/* 隐藏技术属性编辑弹窗 */}
      {activeMetaEntry && (
        <Dialog
          open={Boolean(activeMetaEntry)}
          size="sm"
          title="技术属性"
          description={resolveModelRowMeta(activeMetaEntry, providers, providerSummaries).displayName}
          testId="matrix-meta-dialog"
          onClose={() => setMetaModalEntry(null)}
        >
          {(() => {
            const metaInfo = resolveModelRowMeta(
              activeMetaEntry,
              providers,
              providerSummaries,
            );
            const eff = metaInfo.meta;
            return (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-3 py-1">
                  <div>
                    <div className="font-medium text-[var(--gs-text)]">工具调用（MCP）</div>
                    <div className="text-[11px] text-[var(--gs-text-muted)]">
                      总控协调与编码任务通常需要此能力
                    </div>
                  </div>
                  <SettingsSwitch
                    testId="matrix-meta-tool-calling"
                    ariaLabel="工具调用"
                    checked={eff.toolCalling}
                    disabled={!canManage}
                    onChange={(checked) =>
                      onChangeModelPool(
                        updateMatrixRowMeta(
                          modelPool,
                          activeMetaEntry.providerId,
                          activeMetaEntry.modelId,
                          { toolCalling: checked },
                        ),
                      )
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 py-1">
                  <div>
                    <div className="font-medium text-[var(--gs-text)]">长上下文偏好</div>
                    <div className="text-[11px] text-[var(--gs-text-muted)]">
                      大上下文请求（≥150K Token）优先选用
                    </div>
                  </div>
                  <SettingsSwitch
                    testId="matrix-meta-long-context"
                    ariaLabel="长上下文偏好"
                    checked={eff.longContext}
                    disabled={!canManage}
                    onChange={(checked) =>
                      onChangeModelPool(
                        updateMatrixRowMeta(
                          modelPool,
                          activeMetaEntry.providerId,
                          activeMetaEntry.modelId,
                          { longContext: checked },
                        ),
                      )
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 py-1">
                  <div>
                    <div className="font-medium text-[var(--gs-text)]">轻量快速</div>
                    <div className="text-[11px] text-[var(--gs-text-muted)]">
                      「省流优先」倾向下同难度带优先排前
                    </div>
                  </div>
                  <SettingsSwitch
                    testId="matrix-meta-fast-low-cost"
                    ariaLabel="轻量快速"
                    checked={eff.fastLowCost}
                    disabled={!canManage}
                    onChange={(checked) =>
                      onChangeModelPool(
                        updateMatrixRowMeta(
                          modelPool,
                          activeMetaEntry.providerId,
                          activeMetaEntry.modelId,
                          { fastLowCost: checked },
                        ),
                      )
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-[var(--gs-hairline)] pt-3">
                  <div>
                    <div className="font-medium text-[var(--gs-text)]">上下文上限（K）</div>
                    <div className="text-[11px] text-[var(--gs-text-muted)]">
                      留空跟随自动识别
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    data-testid="matrix-meta-context-k"
                    value={
                      activeMetaEntry.meta?.contextWindowK !== undefined &&
                      activeMetaEntry.meta?.contextWindowK !== null
                        ? String(activeMetaEntry.meta.contextWindowK)
                        : eff.contextWindowK
                          ? String(eff.contextWindowK)
                          : ""
                    }
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        onChangeModelPool(
                          updateMatrixRowMeta(
                            modelPool,
                            activeMetaEntry.providerId,
                            activeMetaEntry.modelId,
                            { contextWindowK: null },
                          ),
                        );
                        return;
                      }
                      const num = Math.trunc(Number(raw));
                      if (Number.isFinite(num) && num >= 1 && num <= 10000) {
                        onChangeModelPool(
                          updateMatrixRowMeta(
                            modelPool,
                            activeMetaEntry.providerId,
                            activeMetaEntry.modelId,
                            { contextWindowK: num },
                          ),
                        );
                      }
                    }}
                    className="gs-input h-8 w-24 rounded-lg px-2.5 text-right tabular-nums text-base sm:text-xs"
                  />
                </div>
              </div>
            );
          })()}
        </Dialog>
      )}

      {/* 默认推理强度弹窗 */}
      {activeEffortEntry && (
        <Dialog
          open={Boolean(activeEffortEntry)}
          size="sm"
          title="默认推理强度"
          description={resolveModelRowMeta(activeEffortEntry, providers, providerSummaries).displayName}
          testId="matrix-effort-dialog"
          onClose={() => setEffortModalEntry(null)}
        >
          {(() => {
            const metaInfo = resolveModelRowMeta(
              activeEffortEntry,
              providers,
              providerSummaries,
            );
            const efforts = metaInfo.model?.supportedEfforts ?? [];
            const cur = activeEffortEntry.defaultEffort ?? "";
            return (
              <div className="space-y-1.5">
                <button
                  type="button"
                  data-testid="matrix-effort-option-auto"
                  onClick={() => {
                    onChangeModelPool(
                      updateMatrixRowEffort(
                        modelPool,
                        activeEffortEntry.providerId,
                        activeEffortEntry.modelId,
                        null,
                      ),
                    );
                    setEffortModalEntry(null);
                  }}
                  className="gs-picker-row !min-h-[40px]"
                  data-selected={!cur ? "true" : "false"}
                >
                  <span className="flex-1 text-xs font-medium text-[var(--gs-text-strong)]">
                    跟随任务难度自动对齐
                  </span>
                  {!cur && <StudioIcon name="check" size="xs" />}
                </button>
                {efforts.map((opt) => {
                  const selected = cur.toLowerCase() === opt.value.toLowerCase();
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`matrix-effort-option-${opt.value}`}
                      onClick={() => {
                        onChangeModelPool(
                          updateMatrixRowEffort(
                            modelPool,
                            activeEffortEntry.providerId,
                            activeEffortEntry.modelId,
                            opt.value,
                          ),
                        );
                        setEffortModalEntry(null);
                      }}
                      className="gs-picker-row !min-h-[40px]"
                      data-selected={selected ? "true" : "false"}
                    >
                      <span className="flex-1 text-xs font-medium text-[var(--gs-text-strong)]">
                        {opt.name || opt.value}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--gs-text-muted)]">
                        {opt.value}
                      </span>
                      {selected && <StudioIcon name="check" size="xs" />}
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </Dialog>
      )}
    </section>
  );
}
