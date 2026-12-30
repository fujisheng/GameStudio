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
  DISPATCH_ACTIVITY_IDS,
  DISPATCH_ACTIVITY_PROFILES,
  isModelSelectedInPool,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchRequestPhase,
  type EffectiveModelCatalogEntry,
  type ModelCapabilityId,
  type ModelPoolConfig,
  type TaskDifficulty,
} from "@gamestudio/protocol";
import { api, type ProviderCatalogSummary } from "../../lib/api";
import { useBackOverlay } from "../../lib/back-overlay-registry";
import {
  DISPATCH_SKIP_REASON_LABELS,
  DISPATCH_SOURCE_LABELS,
  MODEL_TIER_LABELS,
  TASK_DIFFICULTY_LABELS,
  formatProviderShortLabel,
  getModelCapabilityShortLabel,
} from "../../lib/capability-dispatch-ui";
import { getMatrixColumns } from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { FilterTrigger } from "../ui/FilterTrigger";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { SettingsSwitch } from "./SettingsControls";

export interface DispatchSimulatorDialogProps {
  open: boolean;
  initialActivity?: DispatchActivityId;
  providers: ReadonlyArray<ProviderCatalogSummary>;
  models: ReadonlyArray<EffectiveModelCatalogEntry>;
  modelPool?: ModelPoolConfig;
  onClose: () => void;
}

const PHASE_OPTIONS: ReadonlyArray<{ value: DispatchRequestPhase; label: string }> = [
  { value: "initial", label: "首次派单" },
  { value: "retry_escalate", label: "失败升档重试" },
  { value: "quota_failover", label: "限额容灾切换" },
];

export default function DispatchSimulatorDialog({
  open,
  initialActivity = "code_build",
  providers,
  models,
  modelPool,
  onClose,
}: DispatchSimulatorDialogProps) {
  const [activity, setActivity] = useState<DispatchActivityId>(initialActivity);
  const [selectedTags, setSelectedTags] = useState<ModelCapabilityId[]>([]);
  const [difficulty, setDifficulty] = useState<"" | TaskDifficulty>("");
  const [phase, setPhase] = useState<DispatchRequestPhase>("initial");
  const [hasImages, setHasImages] = useState(false);
  const [coolPrimaryPool, setCoolPrimaryPool] = useState(false);
  const [dailyBudgetExceeded, setDailyBudgetExceeded] = useState(false);
  const [extraCooledPools, setExtraCooledPools] = useState<string[]>([]);
  const [visitedPools, setVisitedPools] = useState<string[]>([]);

  const [decision, setDecision] = useState<DispatchDecisionRecord | null>(null);
  const [baselinePrimaryPool, setBaselinePrimaryPool] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const [tagsPopoverPos, setTagsPopoverPos] = useState<CSSProperties>({});
  const tagsAnchorRef = useRef<HTMLButtonElement | null>(null);
  const tagsPopoverRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);

  useBackOverlay(open, onClose, "dispatch-simulator-dialog");

  useEffect(() => {
    if (open) {
      setActivity(initialActivity);
    }
  }, [open, initialActivity]);

  const poolActive = Boolean(modelPool && modelPool.entries.length > 0);
  const visibleModels = useMemo(() => {
    if (!modelPool || modelPool.entries.length === 0) return models;
    return models.filter((m) =>
      isModelSelectedInPool(modelPool, m.providerId, m.modelId),
    );
  }, [models, modelPool]);

  const matrixColumns = useMemo(
    () => (modelPool ? getMatrixColumns(modelPool) : []),
    [modelPool],
  );

  const selectedTagLabels = useMemo(
    () =>
      selectedTags
        .map((id) => matrixColumns.find((col) => col.id === id)?.label ?? id)
        .filter(Boolean),
    [matrixColumns, selectedTags],
  );

  const filteredMatrixColumns = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    if (!q) return matrixColumns;
    return matrixColumns.filter(
      (col) => col.label.toLowerCase().includes(q) || col.id.toLowerCase().includes(q),
    );
  }, [matrixColumns, tagSearch]);

  const syncTagsPopoverPos = useCallback(() => {
    const anchor = tagsAnchorRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const margin = 8;
    const width = Math.min(248, Math.max(200, vw - margin * 2));
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const spaceBelow = vh - rect.bottom - margin - 6;
    const spaceAbove = rect.top - margin - 6;
    if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
      setTagsPopoverPos({
        position: "fixed",
        top: Math.max(margin, rect.bottom + 6),
        left,
        width,
        maxHeight: Math.max(120, Math.min(300, spaceBelow)),
      });
    } else {
      setTagsPopoverPos({
        position: "fixed",
        bottom: Math.max(margin, vh - rect.top + 6),
        left,
        width,
        maxHeight: Math.max(120, Math.min(300, spaceAbove)),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!tagsOpen) return;
    syncTagsPopoverPos();
    window.addEventListener("resize", syncTagsPopoverPos);
    window.addEventListener("scroll", syncTagsPopoverPos, true);
    return () => {
      window.removeEventListener("resize", syncTagsPopoverPos);
      window.removeEventListener("scroll", syncTagsPopoverPos, true);
    };
  }, [tagsOpen, syncTagsPopoverPos]);

  useEffect(() => {
    if (!open && tagsOpen) {
      setTagsOpen(false);
      setTagSearch("");
    }
  }, [open, tagsOpen]);

  useEffect(() => {
    if (!tagsOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (tagsPopoverRef.current?.contains(target)) return;
      if (tagsAnchorRef.current?.contains(target)) return;
      setTagsOpen(false);
      setTagSearch("");
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setTagsOpen(false);
        setTagSearch("");
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [tagsOpen]);

  const discoveredPools = useMemo(() => {
    const pools = new Set<string>();
    for (const m of visibleModels) {
      pools.add(`${m.providerId}:${m.poolId || "default"}`);
    }
    return Array.from(pools).sort();
  }, [visibleModels]);

  const runSimulation = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      let cooledList = [...extraCooledPools];
      if (coolPrimaryPool && baselinePrimaryPool && !cooledList.includes(baselinePrimaryPool)) {
        cooledList.push(baselinePrimaryPool);
      }
      const res = await api.simulateDispatch({
        ...(selectedTags.length > 0 ? { requiredTags: selectedTags } : { activity }),
        ...(difficulty ? { difficulty } : {}),
        ...(poolActive && modelPool ? { modelPoolOverride: modelPool } : {}),
        phase,
        hasImages,
        ...(cooledList.length > 0 ? { simulateCooledPools: cooledList } : {}),
        ...(visitedPools.length > 0 ? { visitedPools } : {}),
        ...(dailyBudgetExceeded ? { dailyBudgetExceeded: true } : {}),
      });
      if (seq !== reqSeqRef.current) return;
      setDecision(res.decision);
      if (!coolPrimaryPool && cooledList.length === 0 && res.decision.selected?.poolKey) {
        setBaselinePrimaryPool(res.decision.selected.poolKey);
      }
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "调度模拟请求失败");
      setDecision(null);
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    activity,
    selectedTags,
    poolActive,
    modelPool,
    difficulty,
    phase,
    hasImages,
    coolPrimaryPool,
    baselinePrimaryPool,
    extraCooledPools,
    visitedPools,
    dailyBudgetExceeded,
  ]);

  useEffect(() => {
    if (!open) return;
    void runSimulation();
  }, [open, runSimulation]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const modelDisplayName = (providerId: string, modelId: string) => {
    const found = visibleModels.find(
      (m) => m.providerId === providerId && m.modelId === modelId,
    );
    return found?.displayName || modelId || "默认模型";
  };

  const visibleSkipped = useMemo(() => {
    const raw = decision?.skippedCandidates ?? [];
    if (!modelPool || modelPool.entries.length === 0) return raw;
    return raw.filter((item) =>
      isModelSelectedInPool(modelPool, item.providerId, item.modelId),
    );
  }, [decision?.skippedCandidates, modelPool]);

  return (
    <div
      className="gs-modal-scrim fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="调度模拟器"
        data-testid="dispatch-simulator-dialog"
        className="gs-modal-fixed-height flex max-h-[88dvh] w-full max-w-[700px] flex-col overflow-hidden rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] text-xs text-[var(--gs-text)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--gs-hairline)] px-4 py-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
              调度模拟器
            </h2>
            <p className="text-[11px] gs-text-muted">
              按当前能力目录、梯队顺序与容灾策略实时演练选模结果与淘汰原因
            </p>
          </div>
          <button
            type="button"
            data-testid="simulator-close-button"
            aria-label="关闭调度模拟器"
            onClick={onClose}
            className="gs-icon-btn rounded-lg p-1.5 gs-text-muted hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="sm" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto gs-scroll-pane p-3.5 sm:p-4 pb-safe space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-medium gs-text-muted">任务活动</div>
              <StudioSelect
                testId="simulator-activity-select"
                ariaLabel="模拟任务活动"
                value={activity}
                size="sm"
                onChange={(val) => {
                  setBaselinePrimaryPool(null);
                  setCoolPrimaryPool(false);
                  setActivity(val as DispatchActivityId);
                }}
                options={DISPATCH_ACTIVITY_IDS.map((id) => ({
                  value: id,
                  label: DISPATCH_ACTIVITY_PROFILES[id].label,
                }))}
                className="w-full"
                menuClassName="!z-[110]"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium gs-text-muted">任务难度</div>
              <StudioSelect
                testId="simulator-difficulty-select"
                ariaLabel="模拟任务难度"
                value={difficulty}
                size="sm"
                onChange={(val) => setDifficulty(val as "" | TaskDifficulty)}
                options={[
                  { value: "", label: "跟随活动默认" },
                  { value: "low", label: TASK_DIFFICULTY_LABELS.low },
                  { value: "medium", label: TASK_DIFFICULTY_LABELS.medium },
                  { value: "high", label: TASK_DIFFICULTY_LABELS.high },
                ]}
                className="w-full"
                menuClassName="!z-[110]"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium gs-text-muted">调度阶段</div>
              <StudioSelect
                testId="simulator-phase-select"
                ariaLabel="模拟调度阶段"
                value={phase}
                size="sm"
                onChange={(val) => setPhase(val as DispatchRequestPhase)}
                options={PHASE_OPTIONS.map((p) => ({
                  value: p.value,
                  label: p.label,
                }))}
                className="w-full"
                menuClassName="!z-[110]"
              />
            </div>
          </div>

          {matrixColumns.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium gs-text-muted shrink-0">
                按能力标签直试
              </span>
              <FilterTrigger
                ref={tagsAnchorRef}
                testId="simulator-tags-trigger"
                label="能力标签"
                icon="sparkles"
                activeCount={selectedTags.length}
                open={tagsOpen}
                aria-haspopup="listbox"
                tooltip={
                  selectedTagLabels.length > 0
                    ? `已选：${selectedTagLabels.join("、")}`
                    : "选择要直试的能力标签"
                }
                onClick={() => setTagsOpen((v) => !v)}
                onClear={selectedTags.length > 0 ? () => setSelectedTags([]) : undefined}
                clearTestId="simulator-tags-clear"
                clearAriaLabel="清空直试能力标签"
              />
              <span className="min-w-0 flex-1 truncate text-[11px] gs-text-muted">
                {selectedTagLabels.length > 0
                  ? `已选：${selectedTagLabels.join(" · ")}`
                  : "不选则按上方任务活动模拟"}
              </span>
              {tagsOpen &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    ref={tagsPopoverRef}
                    data-testid="simulator-tags-popover"
                    role="listbox"
                    aria-multiselectable="true"
                    aria-label="按能力标签直试"
                    style={tagsPopoverPos}
                    className="gs-select-popover gs-ring-hairline-menu fixed z-[110] w-[248px] max-h-[300px] overflow-y-auto overscroll-contain gs-scroll-pane p-1.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2 px-2 py-1">
                      <span className="text-[11px] font-medium text-[var(--gs-text-muted)]">
                        能力标签（多选）
                      </span>
                      {selectedTags.length > 0 && (
                        <button
                          type="button"
                          data-testid="simulator-tags-popover-clear"
                          onClick={() => setSelectedTags([])}
                          className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    {matrixColumns.length > 8 && (
                      <div className="gs-select-search mb-1">
                        <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                        <input
                          type="text"
                          value={tagSearch}
                          data-testid="simulator-tags-search"
                          aria-label="搜索直试能力标签"
                          placeholder="搜索能力标签…"
                          onChange={(e) => setTagSearch(e.target.value)}
                          className="gs-select-search-input"
                        />
                      </div>
                    )}
                    {filteredMatrixColumns.length === 0 ? (
                      <div className="px-2 py-3 text-center text-[11px] text-[var(--gs-text-muted)]">
                        无匹配标签
                      </div>
                    ) : (
                      filteredMatrixColumns.map((col) => {
                        const active = selectedTags.includes(col.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            data-active={active ? "true" : "false"}
                            data-testid={`simulator-tag-${col.id}`}
                            onClick={() =>
                              setSelectedTags((prev) =>
                                prev.includes(col.id)
                                  ? prev.filter((id) => id !== col.id)
                                  : [...prev, col.id],
                              )
                            }
                            className="gs-select-option gs-no-press flex w-full items-center justify-between gap-2 text-left"
                          >
                            <span className="min-w-0 truncate">{col.label}</span>
                            {active && (
                              <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>,
                  document.body,
                )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-[var(--gs-surface-subtle)] px-3 py-2.5">
            <div className="flex items-center gap-2">
              <SettingsSwitch
                testId="simulator-has-images-toggle"
                ariaLabel="附带图片附件"
                checked={hasImages}
                onChange={setHasImages}
              />
              <span className="text-[12px]">附带图片附件（自动要求视觉）</span>
            </div>
            <div className="flex items-center gap-2">
              <SettingsSwitch
                testId="simulator-cool-primary-toggle"
                ariaLabel="模拟主池冷却"
                checked={coolPrimaryPool}
                disabled={!baselinePrimaryPool && !decision?.selected?.poolKey}
                onChange={(checked) => {
                  if (checked && !baselinePrimaryPool && decision?.selected?.poolKey) {
                    setBaselinePrimaryPool(decision.selected.poolKey);
                  }
                  setCoolPrimaryPool(checked);
                }}
              />
              <span className="text-[12px]">
                模拟主池冷却
                {baselinePrimaryPool ? ` (${baselinePrimaryPool})` : ""}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <SettingsSwitch
                testId="simulator-budget-exceeded-toggle"
                ariaLabel="模拟超出每日预算"
                checked={dailyBudgetExceeded}
                onChange={setDailyBudgetExceeded}
              />
              <span className="text-[12px]">模拟超每日预算</span>
            </div>
            <Button
              variant="primary"
              size="md"
              leadingIcon="play"
              loading={loading}
              testId="simulator-run-button"
              onClick={() => void runSimulation()}
              className="ml-auto"
            >
              运行模拟
            </Button>
          </div>

          {discoveredPools.length > 0 && (
            <details className="rounded-lg bg-[var(--gs-surface-subtle)] px-3 py-2">
              <summary className="cursor-pointer select-none text-[11px] font-medium gs-text-muted">
                高级：指定模拟冷却池 / 已访问池（{discoveredPools.length} 个池）
              </summary>
              <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1">
                  <div className="gs-text-muted">模拟冷却池</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {discoveredPools.map((pool) => {
                      const checked = extraCooledPools.includes(pool);
                      return (
                        <label
                          key={`cool-${pool}`}
                          className="inline-flex items-center gap-1 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setExtraCooledPools((prev) =>
                                e.target.checked
                                  ? [...prev, pool]
                                  : prev.filter((x) => x !== pool),
                              )
                            }
                            className="gs-checkbox"
                          />
                          <span className="font-mono text-[11px]">{pool}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="gs-text-muted">模拟本轮已访问池（防乒乓）</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {discoveredPools.map((pool) => {
                      const checked = visitedPools.includes(pool);
                      return (
                        <label
                          key={`visit-${pool}`}
                          className="inline-flex items-center gap-1 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setVisitedPools((prev) =>
                                e.target.checked
                                  ? [...prev, pool]
                                  : prev.filter((x) => x !== pool),
                              )
                            }
                            className="gs-checkbox"
                          />
                          <span className="font-mono text-[11px]">{pool}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </details>
          )}

          {error && (
            <div
              data-testid="simulator-error"
              className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
            >
              <span>{error}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void runSimulation()}
              >
                重试
              </Button>
            </div>
          )}

          {!error && loading && !decision && (
            <div className="flex items-center justify-center gap-2 py-8 gs-text-muted">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在演练调度结果…</span>
            </div>
          )}

          {!error && decision && (
            <div data-testid="simulator-result" className="space-y-3">
              {decision.resolved && decision.selected ? (
                <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                      <span className="text-[13px] font-semibold text-[var(--gs-text-strong)]">
                        {formatProviderShortLabel(decision.selected.providerId, providers)}
                        {" / "}
                        {modelDisplayName(
                          decision.selected.providerId,
                          decision.selected.modelId,
                        )}
                      </span>
                      <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                      <span className="text-[11px] gs-text-secondary">
                        {MODEL_TIER_LABELS[decision.selected.effectiveTier]}档
                      </span>
                      {decision.selected.effort && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span className="text-[11px] gs-text-muted">
                            推理 {decision.selected.effort}
                          </span>
                        </>
                      )}
                      {(decision.selected.imageGenVia === "cli_tool" ||
                        decision.selected.viaImageTool) && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span
                            title={decision.selected.imageGenSource ?? undefined}
                            className="text-[11px] gs-text-muted"
                          >
                            CLI 生图工具
                          </span>
                        </>
                      )}
                      {decision.selected.poolRank && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-[var(--brand,var(--gs-accent-text))]">
                            <StatusDot tone="accent" size={6} />
                            <span>#{decision.selected.poolRank}</span>
                          </span>
                        </>
                      )}
                      {decision.selected.imageGenVia === "native_model" && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span
                            title={decision.selected.imageGenSource ?? undefined}
                            className="text-[11px] gs-text-muted"
                          >
                            原生生图模型
                          </span>
                        </>
                      )}
                      {decision.selected.videoGenVia === "native_model" && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span
                            title={decision.selected.videoGenSource ?? undefined}
                            className="text-[11px] gs-text-muted"
                          >
                            原生生视频模型
                          </span>
                        </>
                      )}
                      {decision.selected.videoGenVia === "cli_tool" && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">·</span>
                          <span
                            title={decision.selected.videoGenSource ?? undefined}
                            className="text-[11px] gs-text-muted"
                          >
                            CLI 视频工具
                          </span>
                        </>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted">
                      <StatusDot tone="success" size={6} />
                      <span>{DISPATCH_SOURCE_LABELS[decision.selectionSource]}</span>
                    </span>
                  </div>

                  <p className="text-[12px] text-[var(--gs-text)] leading-relaxed">
                    {decision.reasonSummary}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] gs-text-muted">
                    <span className="font-mono">{decision.selected.poolKey}</span>
                    <span>· 最低档位 {MODEL_TIER_LABELS[decision.effectiveRequirement.minTier]}</span>
                    {decision.effectiveRequirement.requiredCapabilities.map((cap) => (
                      <span key={cap} className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true">·</span>
                        <span>需:{getModelCapabilityShortLabel(cap)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div
                  data-testid="simulator-stopped-banner"
                  className="gs-callout gs-callout-warning rounded-lg p-3 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="alert-triangle" size="sm" tone="warning" />
                    <span>{DISPATCH_SOURCE_LABELS[decision.selectionSource]}</span>
                  </div>
                  <p className="text-[12px] leading-relaxed">
                    {decision.reasonSummary}
                  </p>
                </div>
              )}

              {decision.fallbackPreview.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium gs-text-muted">
                    后续备选顺位
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] gs-text-secondary tabular-nums">
                    {decision.fallbackPreview.map((fb, idx) => (
                      <span
                        key={`${fb.providerId}-${fb.modelId}-${idx}`}
                        className="inline-flex items-center gap-1.5"
                      >
                        {idx > 0 && (
                          <span aria-hidden="true" className="gs-text-subtle">
                            ·
                          </span>
                        )}
                        <span>
                          #{idx + 1} {formatProviderShortLabel(fb.providerId, providers)}/
                          {modelDisplayName(fb.providerId, fb.modelId)}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium gs-text-muted">
                  已跳过候选（{visibleSkipped.length}）
                  {(decision.unselectedMatchingCount ?? 0) > 0 && (
                    <span className="ml-2 text-[var(--gs-accent-text)]">
                      弹窗中另有 {decision.unselectedMatchingCount} 个未选模型可用
                    </span>
                  )}
                </div>
                {visibleSkipped.length === 0 ? (
                  <div className="rounded-lg bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px] gs-text-muted">
                    当前无被跳过的已选候选模型
                  </div>
                ) : (
                  <div
                    data-testid="simulator-skipped-list"
                    className="max-h-52 overflow-y-auto gs-scroll-chain-y divide-y divide-[var(--gs-hairline)] rounded-lg bg-[var(--gs-surface-subtle)]"
                  >
                    {visibleSkipped.map((item, idx) => {
                      const isDanger =
                        item.reason === "budget_exceeded" ||
                        item.reason === "provider_unavailable";
                      return (
                        <div
                          key={`${item.providerId}-${item.modelId}-${item.reason}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] text-[var(--gs-text)] truncate max-w-full sm:max-w-[230px]">
                              {item.providerId}
                              {item.modelId ? ` / ${item.modelId}` : ""}
                            </span>
                            <span className="gs-text-muted truncate max-w-full sm:max-w-[280px]">
                              {item.detail}
                            </span>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] shrink-0 ${
                              isDanger
                                ? "text-[var(--destructive,var(--gs-danger))]"
                                : "text-[var(--warning,var(--gs-warning))]"
                            }`}
                          >
                            <StatusDot tone={isDanger ? "danger" : "warning"} size={6} />
                            <span>{DISPATCH_SKIP_REASON_LABELS[item.reason] ?? item.reason}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
