import { useEffect, useMemo, useState } from "react";
import type {
  DispatchBias,
  ModelFallbackPolicy,
  ModelPoolConfig,
} from "@gamestudio/protocol";
import type { DiscoveredProviderInfo } from "../../lib/api";
import {
  DISPATCH_BIAS_OPTIONS,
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

  const summaryText = useMemo(() => {
    const biasLabel =
      DISPATCH_BIAS_OPTIONS.find((b) => b.value === modelPool.dispatchBias)?.label ??
      "均衡推荐";
    const parts = [biasLabel];
    if (modelFallbackPolicy.strictCapabilityFloor) parts.push("严格难度底线");
    if (modelFallbackPolicy.allowUpwardTierBorrow) parts.push("允许向上借档");
    if (modelFallbackPolicy.autoSameModelCrossProvider) parts.push("跨 CLI 同款接力");
    return parts.join(" · ");
  }, [
    modelPool.dispatchBias,
    modelFallbackPolicy.allowUpwardTierBorrow,
    modelFallbackPolicy.autoSameModelCrossProvider,
    modelFallbackPolicy.strictCapabilityFloor,
  ]);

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
        emptyLabel: "自动从矩阵选择（推荐）",
      }),
    [providers, modelPool],
  );

  return (
    <section
      id="settings-global-dispatch-prefs-section"
      data-testid="settings-global-dispatch-prefs-card"
      className="gs-matrix-prefs-card gs-squircle"
      data-highlighted={highlighted ? "true" : "false"}
    >
      <button
        type="button"
        data-testid="settings-global-dispatch-prefs-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="gs-matrix-prefs-toggle"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
              全局调度偏好
            </span>
            {isPinnedStale && (
              <span
                data-testid="pinned-coordinator-stale-badge"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]"
              >
                <StatusDot tone="warning" size={6} />
                <span>总控模型已移出</span>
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
        <div className="divide-y divide-[var(--gs-hairline)] border-t border-[var(--gs-hairline)]">
          <SettingsRow
            label="调度倾向"
            hint="控制同任务难度下矩阵的选模带顺序"
            help={UI_HELP_COPY.globalDispatchPrefs}
          >
            <StudioSelect
              testId="settings-dispatch-bias-select"
              ariaLabel="调度倾向"
              value={modelPool.dispatchBias}
              disabled={!canManage}
              size="sm"
              onChange={(val) =>
                onChangeModelPool({
                  ...modelPool,
                  dispatchBias: val as DispatchBias,
                })
              }
              options={DISPATCH_BIAS_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
                hint: opt.description,
              }))}
              preferredMenuWidth={280}
              className="w-36"
            />
          </SettingsRow>

          <SettingsRow
            label="严格难度底线保护"
            hint="拒绝用低档或免费模型顶替中高难度任务（独立生效）"
            help={UI_HELP_COPY.strictTierFloor}
          >
            <SettingsSwitch
              testId="settings-failover-strict-floor"
              ariaLabel="严格难度底线保护"
              checked={modelFallbackPolicy.strictCapabilityFloor}
              disabled={!canManage}
              onChange={(checked) =>
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  strictCapabilityFloor: checked,
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            label="同难度耗尽时允许向上借档"
            hint="当前难度无健康模型时临时向更高档位借用（独立生效）"
            help={UI_HELP_COPY.upwardTierBorrow}
          >
            <SettingsSwitch
              testId="settings-failover-upward-borrow"
              ariaLabel="同难度耗尽时允许向上借档"
              checked={modelFallbackPolicy.allowUpwardTierBorrow}
              disabled={!canManage}
              onChange={(checked) =>
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  allowUpwardTierBorrow: checked,
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            label="优先同 CLI 换池接力"
            hint="仅在「额度与订阅」开启限额自动回退时生效"
            help={UI_HELP_COPY.preferSameCli}
          >
            <SettingsSwitch
              testId="settings-failover-prefer-same-cli"
              ariaLabel="优先同 CLI 换池接力"
              checked={modelFallbackPolicy.preferSameCli}
              disabled={!canManage}
              onChange={(checked) =>
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  preferSameCli: checked,
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            label="同款模型跨 CLI 接力"
            hint="仅在「额度与订阅」开启限额自动回退时生效"
            help={UI_HELP_COPY.crossCliRelay}
          >
            <SettingsSwitch
              testId="settings-failover-cross-cli"
              ariaLabel="同款模型跨 CLI 接力"
              checked={modelFallbackPolicy.autoSameModelCrossProvider}
              disabled={!canManage}
              onChange={(checked) =>
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  autoSameModelCrossProvider: checked,
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            label="连续 429 自动视同短冷却"
            hint="仅在「额度与订阅」开启限额自动回退时生效"
            help={UI_HELP_COPY.repeated429Cooldown}
          >
            <SettingsSwitch
              testId="settings-failover-429-cooldown"
              ariaLabel="连续 429 自动视同短冷却"
              checked={modelFallbackPolicy.treatRepeatedRateLimitAsCooldown}
              disabled={!canManage}
              onChange={(checked) =>
                onChangeFallbackPolicy({
                  ...modelFallbackPolicy,
                  treatRepeatedRateLimitAsCooldown: checked,
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            label="固定总控模型"
            hint="留空则按矩阵 [读文档 + 工具调用] 中等难度动态择优"
            help={UI_HELP_COPY.pinnedCoordinator}
          >
            <div className="flex flex-wrap items-center justify-end gap-2">
              {isPinnedStale && (
                <div className="gs-stale-binding-bar !py-1 !px-2">
                  <span data-testid="pinned-coordinator-stale-badge">
                    已移出我的模型
                  </span>
                  <button
                    type="button"
                    data-testid="pinned-coordinator-reset-auto"
                    disabled={!canManage}
                    onClick={() =>
                      onChangeModelPool({
                        ...modelPool,
                        pinnedCoordinator: null,
                      })
                    }
                    className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                  >
                    切回自动
                  </button>
                </div>
              )}
              <StudioSelect
                testId="settings-pinned-coordinator-select"
                ariaLabel="固定总控模型"
                value={pinnedValue}
                disabled={!canManage}
                size="sm"
                options={pinnedOptions}
                preferredMenuWidth={280}
                className="w-56"
                onChange={(val) => {
                  if (!val) {
                    onChangeModelPool({ ...modelPool, pinnedCoordinator: null });
                    return;
                  }
                  const sep = val.indexOf("::");
                  if (sep <= 0) return;
                  onChangeModelPool({
                    ...modelPool,
                    pinnedCoordinator: {
                      providerId: val.slice(0, sep),
                      modelId: val.slice(sep + 2),
                    },
                  });
                }}
              />
            </div>
          </SettingsRow>
        </div>
      )}
    </section>
  );
}
