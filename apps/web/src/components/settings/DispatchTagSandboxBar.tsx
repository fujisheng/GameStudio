import type { DispatchDecisionRecord, ModelCapabilityId, TaskDifficulty } from "@gamestudio/protocol";
import type { DiscoveredProviderInfo, ProviderCatalogSummary } from "../../lib/api";
import { DISPATCH_SOURCE_LABELS, formatProviderShortLabel } from "../../lib/capability-dispatch-ui";
import {
  formatDifficultyShort,
  type MatrixColumnMeta,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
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

  return (
    <div data-testid="matrix-sandbox-bar" className="gs-matrix-sandbox-bar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-[var(--gs-text-muted)] mr-0.5">
            模拟需求
          </span>
          {columns.map((col) => {
            const active = selectedTags.includes(col.id);
            return (
              <button
                key={col.id}
                type="button"
                aria-pressed={active}
                data-testid={`matrix-sandbox-tag-${col.id}`}
                data-active={active ? "true" : "false"}
                onClick={() => onToggleTag(col.id)}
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

          <button
            type="button"
            aria-pressed={hasImages}
            data-testid="matrix-sandbox-images"
            data-active={hasImages ? "true" : "false"}
            onClick={onToggleImages}
            className={`inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 shadow-none px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              hasImages
                ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            }`}
          >
            <StudioIcon name="image" size="xs" />
            <span>带图</span>
          </button>

          <button
            type="button"
            aria-pressed={coolPrimaryPool}
            disabled={!baselinePrimaryPoolKey && !coolPrimaryPool}
            data-testid="matrix-sandbox-cool-primary"
            data-active={coolPrimaryPool ? "true" : "false"}
            onClick={onToggleCoolPrimary}
            title={
              baselinePrimaryPoolKey
                ? `模拟冷却主池 ${baselinePrimaryPoolKey}`
                : "暂无可模拟冷却的主池"
            }
            className={`inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 shadow-none px-2 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
              coolPrimaryPool
                ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            }`}
          >
            <StudioIcon name="clock" size="xs" />
            <span>主池冷却</span>
          </button>
        </div>
      </div>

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
