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
import type { DispatchDecisionRecord, ModelCapabilityId, TaskDifficulty } from "@gamestudio/protocol";
import type { DiscoveredProviderInfo, ProviderCatalogSummary } from "../../lib/api";
import { DISPATCH_SOURCE_LABELS, formatProviderShortLabel } from "../../lib/capability-dispatch-ui";
import {
  formatDifficultyShort,
  type MatrixColumnMeta,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { FilterTrigger } from "../ui/FilterTrigger";
import { StatusDot } from "../ui/StatusDot";

export interface DispatchTagSandboxBarProps {
  columns: ReadonlyArray<MatrixColumnMeta>;
  selectedTags: ReadonlyArray<ModelCapabilityId>;
  difficulty: TaskDifficulty;
  hasImages: boolean;
  coolPrimaryPool: boolean;
  baselinePrimaryPoolKey: string | null;
  decision: DispatchDecisionRecord | null;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  providerSummaries?: ReadonlyArray<ProviderCatalogSummary>;
  onToggleTag: (colId: ModelCapabilityId) => void;
  onChangeDifficulty: (diff: TaskDifficulty) => void;
  onToggleImages: () => void;
  onToggleCoolPrimary: () => void;
  onOpenPicker?: () => void;
  onEnableUpwardBorrow?: () => void;
}

const SANDBOX_DIFFS: ReadonlyArray<{ value: TaskDifficulty; label: string }> = [
  { value: "low", label: "简" },
  { value: "medium", label: "中" },
  { value: "high", label: "难" },
];

function computeAnchoredPopoverStyle(
  anchor: HTMLElement | null,
  preferredWidth: number,
  estimatedHeight: number,
): CSSProperties {
  if (!anchor || typeof window === "undefined") {
    return { position: "fixed", top: 64, left: 8, width: preferredWidth };
  }
  const rect = anchor.getBoundingClientRect();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const margin = 8;
  const width = Math.min(preferredWidth, Math.max(200, vw - margin * 2));
  const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
  const spaceBelow = vh - rect.bottom - margin - 6;
  const spaceAbove = rect.top - margin - 6;
  if (spaceBelow >= Math.min(estimatedHeight, 180) || spaceBelow >= spaceAbove) {
    return {
      position: "fixed",
      top: Math.max(margin, rect.bottom + 6),
      left,
      width,
      maxHeight: Math.max(120, Math.min(300, spaceBelow)),
    };
  }
  return {
    position: "fixed",
    bottom: Math.max(margin, vh - rect.top + 6),
    left,
    width,
    maxHeight: Math.max(120, Math.min(300, spaceAbove)),
  };
}

export function DispatchTagSandboxBar({
  columns,
  selectedTags,
  difficulty,
  hasImages,
  coolPrimaryPool,
  baselinePrimaryPoolKey,
  decision,
  providers,
  providerSummaries,
  onToggleTag,
  onChangeDifficulty,
  onToggleImages,
  onToggleCoolPrimary,
  onOpenPicker,
  onEnableUpwardBorrow,
}: DispatchTagSandboxBarProps) {
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const [conditionsOpen, setConditionsOpen] = useState(false);
  const [tagsPos, setTagsPos] = useState<CSSProperties>({});
  const [conditionsPos, setConditionsPos] = useState<CSSProperties>({});

  const tagsAnchorRef = useRef<HTMLButtonElement | null>(null);
  const tagsPopoverRef = useRef<HTMLDivElement | null>(null);
  const conditionsAnchorRef = useRef<HTMLButtonElement | null>(null);
  const conditionsPopoverRef = useRef<HTMLDivElement | null>(null);

  const selectedTagLabels = useMemo(
    () =>
      selectedTags
        .map((id) => columns.find((c) => c.id === id)?.label ?? id)
        .filter(Boolean),
    [columns, selectedTags],
  );

  const filteredColumns = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    if (!q) return columns;
    return columns.filter(
      (col) => col.label.toLowerCase().includes(q) || col.id.toLowerCase().includes(q),
    );
  }, [columns, tagSearch]);

  const activeConditionCount = (hasImages ? 1 : 0) + (coolPrimaryPool ? 1 : 0);
  const activeConditionLabels = useMemo(() => {
    const list: string[] = [];
    if (hasImages) list.push("带图");
    if (coolPrimaryPool) list.push("主池冷却");
    return list;
  }, [hasImages, coolPrimaryPool]);

  const syncTagsPos = useCallback(() => {
    setTagsPos(computeAnchoredPopoverStyle(tagsAnchorRef.current, 240, 280));
  }, []);

  const syncConditionsPos = useCallback(() => {
    setConditionsPos(computeAnchoredPopoverStyle(conditionsAnchorRef.current, 248, 160));
  }, []);

  useLayoutEffect(() => {
    if (!tagsOpen) return;
    syncTagsPos();
    window.addEventListener("resize", syncTagsPos);
    window.addEventListener("scroll", syncTagsPos, true);
    return () => {
      window.removeEventListener("resize", syncTagsPos);
      window.removeEventListener("scroll", syncTagsPos, true);
    };
  }, [tagsOpen, syncTagsPos]);

  useLayoutEffect(() => {
    if (!conditionsOpen) return;
    syncConditionsPos();
    window.addEventListener("resize", syncConditionsPos);
    window.addEventListener("scroll", syncConditionsPos, true);
    return () => {
      window.removeEventListener("resize", syncConditionsPos);
      window.removeEventListener("scroll", syncConditionsPos, true);
    };
  }, [conditionsOpen, syncConditionsPos]);

  useEffect(() => {
    if (!tagsOpen && !conditionsOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (tagsOpen) {
        if (
          !tagsPopoverRef.current?.contains(target) &&
          !tagsAnchorRef.current?.contains(target)
        ) {
          setTagsOpen(false);
          setTagSearch("");
        }
      }
      if (conditionsOpen) {
        if (
          !conditionsPopoverRef.current?.contains(target) &&
          !conditionsAnchorRef.current?.contains(target)
        ) {
          setConditionsOpen(false);
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setTagsOpen(false);
        setTagSearch("");
        setConditionsOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [tagsOpen, conditionsOpen]);

  const handleClearAllTags = () => {
    [...selectedTags].forEach((tagId) => onToggleTag(tagId));
  };

  const handleClearAllConditions = () => {
    if (hasImages) onToggleImages();
    if (coolPrimaryPool) onToggleCoolPrimary();
  };

  const shortProv = (pid: string) =>
    formatProviderShortLabel(
      pid,
      providerSummaries && providerSummaries.length > 0 ? providerSummaries : providers,
    );
  const findModelLabel = (pid: string, mid: string) => {
    const prov = providers.find((p) => p.id === pid);
    const model = prov?.models?.find((m) => m.id.toLowerCase() === mid.toLowerCase());
    return model?.displayName?.trim() || model?.name?.trim() || mid;
  };

  const tagsPopoverPortal =
    tagsOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={tagsPopoverRef}
            data-testid="matrix-sandbox-tags-popover"
            role="listbox"
            aria-multiselectable="true"
            aria-label="选择模拟能力标签"
            style={tagsPos}
            className="gs-select-popover gs-ring-hairline-menu fixed z-[110] w-[240px] max-h-[300px] overflow-y-auto overscroll-contain gs-scroll-pane p-1.5 text-[12px]"
          >
            <div className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="text-[11px] font-medium text-[var(--gs-text-muted)]">
                能力标签（多选）
              </span>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  data-testid="matrix-sandbox-tags-popover-clear"
                  onClick={handleClearAllTags}
                  className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2"
                >
                  清空
                </button>
              )}
            </div>
            {columns.length > 8 && (
              <div className="gs-select-search mb-1">
                <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                <input
                  type="text"
                  value={tagSearch}
                  data-testid="matrix-sandbox-tags-search"
                  aria-label="搜索能力标签"
                  placeholder="搜索能力标签…"
                  onChange={(e) => setTagSearch(e.target.value)}
                  className="gs-select-search-input"
                />
              </div>
            )}
            {filteredColumns.length === 0 ? (
              <div className="px-2 py-3 text-center text-[11px] text-[var(--gs-text-muted)]">
                无匹配标签
              </div>
            ) : (
              filteredColumns.map((col) => {
                const active = selectedTags.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-testid={`matrix-sandbox-tag-${col.id}`}
                    data-active={active ? "true" : "false"}
                    onClick={() => onToggleTag(col.id)}
                    className="gs-select-option gs-no-press flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="min-w-0 truncate">{col.label}</span>
                    {active && <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />}
                  </button>
                );
              })
            )}
          </div>,
          document.body,
        )
      : null;

  const conditionsPopoverPortal =
    conditionsOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={conditionsPopoverRef}
            data-testid="matrix-sandbox-conditions-popover"
            role="listbox"
            aria-multiselectable="true"
            aria-label="模拟条件"
            style={conditionsPos}
            className="gs-select-popover gs-ring-hairline-menu fixed z-[110] w-[248px] max-h-[300px] overflow-y-auto overscroll-contain gs-scroll-pane p-1.5 text-[12px]"
          >
            <div className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="text-[11px] font-medium text-[var(--gs-text-muted)]">
                模拟条件
              </span>
              {activeConditionCount > 0 && (
                <button
                  type="button"
                  data-testid="matrix-sandbox-conditions-popover-clear"
                  onClick={handleClearAllConditions}
                  className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2"
                >
                  清空
                </button>
              )}
            </div>
            <button
              type="button"
              role="option"
              aria-selected={hasImages}
              data-testid="matrix-sandbox-images"
              data-active={hasImages ? "true" : "false"}
              onClick={onToggleImages}
              className="gs-select-option gs-no-press flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name="image" size="xs" tone={hasImages ? "primary" : "muted"} className="shrink-0" />
                <span className="min-w-0 truncate">
                  <span>带图</span>
                  <span className="ml-1.5 text-[11px] text-[var(--gs-text-muted)]">
                    自动要求视觉
                  </span>
                </span>
              </span>
              {hasImages && <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />}
            </button>
            <button
              type="button"
              role="option"
              aria-selected={coolPrimaryPool}
              disabled={!baselinePrimaryPoolKey && !coolPrimaryPool}
              data-testid="matrix-sandbox-cool-primary"
              data-active={coolPrimaryPool ? "true" : "false"}
              title={
                baselinePrimaryPoolKey
                  ? `模拟冷却主池 ${baselinePrimaryPoolKey}`
                  : "暂无可模拟冷却的主池"
              }
              onClick={onToggleCoolPrimary}
              className="gs-select-option gs-no-press flex w-full items-center justify-between gap-2 text-left disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name="clock" size="xs" tone={coolPrimaryPool ? "primary" : "muted"} className="shrink-0" />
                <span className="min-w-0 truncate">
                  <span>主池冷却</span>
                  <span className="ml-1.5 text-[11px] text-[var(--gs-text-muted)]">
                    {baselinePrimaryPoolKey ? baselinePrimaryPoolKey : "暂无可冷却主池"}
                  </span>
                </span>
              </span>
              {coolPrimaryPool && <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />}
            </button>
          </div>,
          document.body,
        )
      : null;

  return (
    <div data-testid="matrix-sandbox-bar" className="gs-matrix-sandbox-bar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-[var(--gs-text-muted)] mr-0.5">
            模拟需求
          </span>
          <FilterTrigger
            ref={tagsAnchorRef}
            testId="matrix-sandbox-tags-trigger"
            label="能力标签"
            icon="sparkles"
            activeCount={selectedTags.length}
            open={tagsOpen}
            aria-haspopup="listbox"
            tooltip={
              selectedTagLabels.length > 0
                ? `已选：${selectedTagLabels.join("、")}`
                : "选择模拟能力标签"
            }
            onClick={() => {
              setConditionsOpen(false);
              setTagsOpen((v) => !v);
            }}
            onClear={selectedTags.length > 0 ? handleClearAllTags : undefined}
            clearTestId="matrix-sandbox-tags-clear"
            clearAriaLabel="清空能力标签"
          />
          {selectedTagLabels.length > 0 && (
            <span className="text-[11px] text-[var(--gs-text-muted)] truncate max-w-[260px]">
              {selectedTagLabels.join(" · ")}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="radiogroup"
            aria-label="试测难度"
            className="gs-v3-settings-segmented"
          >
            {SANDBOX_DIFFS.map((opt) => {
              const selected = difficulty === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`matrix-sandbox-diff-${opt.value}`}
                  data-selected={selected ? "true" : "false"}
                  onClick={() => onChangeDifficulty(opt.value)}
                  className="gs-v3-settings-segment !min-h-[22px] !px-2.5 !py-0 !text-[11px]"
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <FilterTrigger
            ref={conditionsAnchorRef}
            testId="matrix-sandbox-conditions-trigger"
            label="模拟条件"
            icon="sliders"
            activeCount={activeConditionCount}
            open={conditionsOpen}
            aria-haspopup="listbox"
            tooltip={
              activeConditionLabels.length > 0
                ? `已开启：${activeConditionLabels.join("、")}`
                : "带图 / 主池冷却"
            }
            onClick={() => {
              setTagsOpen(false);
              setConditionsOpen((v) => !v);
            }}
            onClear={activeConditionCount > 0 ? handleClearAllConditions : undefined}
            clearTestId="matrix-sandbox-conditions-clear"
            clearAriaLabel="清空模拟条件"
          />
        </div>
      </div>
      {tagsPopoverPortal}
      {conditionsPopoverPortal}

      {decision && (
        <div
          data-testid="matrix-sandbox-summary"
          className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[12px]"
        >
          {decision.resolved && decision.selected ? (
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                data-kind="primary"
                className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-[var(--brand,var(--gs-accent-text))]"
              >
                <StatusDot tone="accent" size={6} />
                <span>#1 首选</span>
              </span>
              <span className="font-medium text-[var(--gs-text-strong)] truncate">
                {decision.selected.poolRank ? `#${decision.selected.poolRank} ` : ""}
                {findModelLabel(decision.selected.providerId, decision.selected.modelId)}
              </span>
              <span className="text-[11px] text-[var(--gs-text-muted)]">
                ({shortProv(decision.selected.providerId)} · {formatDifficultyShort(decision.selected.effectiveTier)}档)
              </span>
              {decision.fallbackPreview[0] && (
                <>
                  <span className="text-[var(--gs-text-subtle)]">·</span>
                  <span
                    data-kind="fallback"
                    className="text-[11px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]"
                  >
                    #2 回退
                  </span>
                  <span className="text-[var(--gs-text-secondary)] truncate">
                    {decision.fallbackPreview[0].poolRank
                      ? `#${decision.fallbackPreview[0].poolRank} `
                      : ""}
                    {findModelLabel(
                      decision.fallbackPreview[0].providerId,
                      decision.fallbackPreview[0].modelId,
                    )}
                  </span>
                </>
              )}
              <span className="text-[11px] text-[var(--gs-text-subtle)]">
                · {DISPATCH_SOURCE_LABELS[decision.selectionSource]}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <StudioIcon name="alert-triangle" size="xs" tone="warning" />
              <span className="text-[var(--gs-text-secondary)]">
                {decision.reasonSummary}
              </span>
              {(decision.actionHint === "select_models" ||
                (decision.unselectedMatchingCount ?? 0) > 0) &&
                onOpenPicker && (
                  <button
                    type="button"
                    data-testid="matrix-sandbox-open-picker"
                    onClick={onOpenPicker}
                    className="text-[11px] font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                  >
                    打开选择模型
                  </button>
                )}
              {decision.actionHint === "enable_upward_borrow" &&
                onEnableUpwardBorrow && (
                  <button
                    type="button"
                    data-testid="matrix-sandbox-enable-borrow"
                    onClick={onEnableUpwardBorrow}
                    className="text-[11px] font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                  >
                    开启向上借档
                  </button>
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
