import type { DispatchDecisionRecord } from "@gamestudio/protocol";
import type { DiscoveredProviderInfo, ProviderCatalogSummary } from "../../lib/api";
import { formatProviderShortLabel } from "../../lib/capability-dispatch-ui";
import {
  MODEL_POOL_TEST_SCENARIOS,
  type ModelPoolTestScenario,
} from "../../lib/model-pool-ui";
import { StudioIcon } from "../icons";
import { StatusDot } from "../ui/StatusDot";

export interface DispatchTagSandboxBarProps {
  activeScenarioId: string;
  simulated429RowKey: string | null;
  decision: DispatchDecisionRecord | null;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  providerSummaries?: ReadonlyArray<ProviderCatalogSummary>;
  onSelectScenario: (scenario: ModelPoolTestScenario) => void;
  onOpenPicker?: () => void;
}

export function DispatchTagSandboxBar({
  activeScenarioId,
  simulated429RowKey,
  decision,
  providers,
  providerSummaries,
  onSelectScenario,
  onOpenPicker,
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

  const activeScenario =
    MODEL_POOL_TEST_SCENARIOS.find((s) => s.id === activeScenarioId) ??
    MODEL_POOL_TEST_SCENARIOS[0]!;

  return (
    <div
      className="gs-pool-sandbox"
      data-testid="matrix-sandbox-bar"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--gs-text-strong)]">
          <StudioIcon name="play" size="xs" tone="muted" />
          <span>试测调度</span>
          <span className="text-[11px] font-normal text-[var(--gs-text-muted)]">
            切换场景即时查看下方命中顺序
          </span>
        </div>
        <span className="text-[11px] text-[var(--gs-text-muted)]">
          {activeScenario.description}
        </span>
      </div>

      <div
        role="group"
        aria-label="试测场景"
        className="flex flex-wrap items-center gap-1.5"
      >
        {MODEL_POOL_TEST_SCENARIOS.map((sc) => {
          const active = sc.id === activeScenarioId;
          return (
            <button
              key={sc.id}
              type="button"
              data-testid={`sandbox-scenario-${sc.id}`}
              data-active={active ? "true" : "false"}
              aria-pressed={active}
              onClick={() => onSelectScenario(sc)}
              className="gs-pool-scenario-chip"
            >
              <span>{sc.label}</span>
              <span className="gs-pool-scenario-badge">{sc.badge}</span>
            </button>
          );
        })}
      </div>

      {decision && (
        <div
          className="gs-pool-sandbox-result"
          data-tone={decision.resolved ? "ok" : "warning"}
          data-testid="matrix-sandbox-result"
        >
          <StatusDot
            tone={decision.resolved ? "success" : "warning"}
            size={6}
            className="mt-1 shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            {decision.resolved && decision.selected ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  <span className="font-semibold text-[var(--gs-text-strong)]">
                    {simulated429RowKey ? "已自动顺延 →" : "命中"}
                    {" "}#{decision.selected.poolRank ?? 1}{" "}
                    {findModelLabel(
                      decision.selected.providerId,
                      decision.selected.modelId,
                    )}
                  </span>
                  <span className="text-[11px] text-[var(--gs-text-muted)]">
                    {shortProv(decision.selected.providerId)}
                    {decision.selected.effort ? ` · ${decision.selected.effort}` : ""}
                  </span>
                  {decision.fallbackPreview.length > 0 && (
                    <span className="text-[11px] text-[var(--gs-text-muted)]">
                      · 顺延：
                      {decision.fallbackPreview
                        .slice(0, 2)
                        .map(
                          (f) =>
                            `#${f.poolRank ?? "?"} ${findModelLabel(f.providerId, f.modelId)}`,
                        )
                        .join(" → ")}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--gs-text-muted)]">
                  {decision.reasonSummary}
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-[var(--gs-text-strong)]">
                  {decision.reasonSummary}
                </span>
                {onOpenPicker && decision.unselectedMatchingCount ? (
                  <button
                    type="button"
                    data-testid="matrix-sandbox-action-btn"
                    onClick={onOpenPicker}
                    className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2 shrink-0"
                  >
                    + 添加模型
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
