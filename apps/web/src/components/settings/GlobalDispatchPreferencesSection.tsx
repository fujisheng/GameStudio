import { useEffect, useMemo, useState } from "react";
import type { ModelFallbackPolicy, ModelPoolConfig } from "@gamestudio/protocol";
import type { DiscoveredProviderInfo } from "../../lib/api";
import {
  buildSelectedModelSelectOptions,
  isBindingStaleInPool,
} from "../../lib/model-pool-ui";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { StudioIcon } from "../icons";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { SettingsRow, SettingsSwitch } from "./SettingsControls";

export interface GlobalDispatchPreferencesSectionProps {
  modelPool: ModelPoolConfig;
  modelFallbackPolicy: ModelFallbackPolicy;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  canManage: boolean;
  highlighted?: boolean;
  onChangeModelPool: (nextPool: ModelPoolConfig) => void;
  onChangeFallbackPolicy: (nextPolicy: ModelFallbackPolicy) => void;
}

export function GlobalDispatchPreferencesSection({
  modelPool,
  modelFallbackPolicy,
  providers,
  canManage,
  highlighted = false,
  onChangeModelPool,
  onChangeFallbackPolicy,
}: GlobalDispatchPreferencesSectionProps) {
  const [expanded, setExpanded] = useState(highlighted);

  useEffect(() => {
    if (highlighted) setExpanded(true);
  }, [highlighted]);

  const pinned = modelPool.pinnedCoordinator ?? null;
  const isPinnedStale = isBindingStaleInPool(
    modelPool,
    3,
    pinned?.providerId,
    pinned?.modelId,
  );
  const pinnedValue =
    pinned && !isPinnedStale ? `${pinned.providerId}::${pinned.modelId}` : "";

  const pinnedOptions = useMemo(
    () =>
      buildSelectedModelSelectOptions({
        providers,
        pool: modelPool,
        dispatchSchemaVersion: 3,
        emptyLabel: "自动按模型池策略选用（推荐）",
      }),
    [providers, modelPool],
  );

  const relayEnabled = modelFallbackPolicy.enabled !== false;

  const summaryText = useMemo(() => {
    const parts = [relayEnabled ? "已开启限额自动顺延接力" : "限额时等待恢复"];
    parts.push(
      pinned && !isPinnedStale ? `固定主管：${pinned.modelId}` : "项目主管自动选用",
    );
    return parts.join(" · ");
  }, [relayEnabled, pinned, isPinnedStale]);

  return (
    <section
      id="settings-global-dispatch-prefs-section"
      data-testid="settings-global-dispatch-prefs-card"
      className="gs-pool-prefs-card gs-squircle"
      data-highlighted={highlighted ? "true" : "false"}
    >
      <button
        type="button"
        data-testid="settings-global-dispatch-prefs-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="gs-pool-prefs-toggle"
      >
        <div className="min-w-0 flex-1 space-y-0.5 text-left">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
              高级调度设置
            </span>
            {isPinnedStale && (
              <span
                data-testid="pinned-coordinator-stale-badge"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]"
              >
                <StatusDot tone="warning" size={6} />
                <span>主管模型已移出</span>
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--gs-text-muted)] truncate">
            {summaryText}
          </div>
        </div>
        <StudioIcon
          name={expanded ? "chevron-down" : "chevron-right"}
          size="sm"
          tone="muted"
          className="shrink-0"
        />
      </button>

      {expanded && (
        <div className="border-t border-[var(--gs-hairline)] px-4 divide-y divide-[var(--gs-hairline)]">
          <SettingsRow
            label="限额自动顺延接力"
            hint="触发 429 或额度冷却时自动切换至池内下一个健康模型（同款优先）"
            help={UI_HELP_COPY.preferSameCli}
          >
            <SettingsSwitch
              testId="settings-relay-auto-failover-toggle"
              ariaLabel="限额自动顺延接力"
              checked={relayEnabled}
              disabled={!canManage}
              onChange={(checked) => {
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  enabled: checked,
                  autoSameModelCrossProvider: checked,
                });
              }}
            />
          </SettingsRow>

          <SettingsRow
            label="固定项目主管模型"
            hint="仅可选已加入模型池的模型，留空则按调度策略自动选用"
            help={UI_HELP_COPY.pinnedCoordinator}
          >
            <div className="flex flex-wrap items-center gap-2">
              {isPinnedStale && canManage && (
                <button
                  type="button"
                  data-testid="pinned-coordinator-reset-auto"
                  onClick={() =>
                    onChangeModelPool({ ...modelPool, pinnedCoordinator: null })
                  }
                  className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2 shrink-0"
                >
                  恢复自动
                </button>
              )}
              <StudioSelect
              testId="settings-pinned-coordinator-select"
              ariaLabel="固定项目主管模型"
              value={pinnedValue}
              disabled={!canManage}
              onChange={(raw) => {
                if (!raw) {
                  onChangeModelPool({ ...modelPool, pinnedCoordinator: null });
                  return;
                }
                const sep = raw.indexOf("::");
                if (sep <= 0) return;
                const providerId = raw.slice(0, sep);
                const modelId = raw.slice(sep + 2);
                onChangeModelPool({
                  ...modelPool,
                  pinnedCoordinator: { providerId, modelId },
                });
              }}
              options={pinnedOptions}
              className="w-full sm:w-auto sm:min-w-[210px] sm:max-w-[280px] max-w-full min-w-0"
            />
            </div>
          </SettingsRow>
        </div>
      )}
    </section>
  );
}
