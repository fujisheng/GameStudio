import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
      if (e.key === "Escape") {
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
        className="flex max-h-[88dvh] w-full max-w-[700px] flex-col overflow-hidden rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] text-xs text-[var(--gs-text)]"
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
              />
            </div>
          </div>

          {matrixColumns.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium gs-text-muted mr-1">
                按能力标签直试
              </span>
              {matrixColumns.map((col) => {
                const active = selectedTags.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    aria-pressed={active}
                    data-active={active ? "true" : "false"}
                    data-testid={`simulator-tag-${col.id}`}
                    onClick={() =>
                      setSelectedTags((prev) =>
                        prev.includes(col.id)
                          ? prev.filter((id) => id !== col.id)
                          : [...prev, col.id],
                      )
                    }
                    className={`inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 shadow-none px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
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
                    className="max-h-52 overflow-y-auto gs-scroll-pane divide-y divide-[var(--gs-hairline)] rounded-lg bg-[var(--gs-surface-subtle)]"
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
