import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveState,
} from "../../../lib/settings-autosave";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import {
  getQuotaSourceLabel,
  getRemainingPercent,
} from "../../../lib/subscription-usage-ui";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { StatusDot } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";
import { SettingsRow, SettingsSection, SettingsSwitch } from "../SettingsControls";
import { useStudioServerSettings } from "./useStudioServerSettings";

type QuotaDraft = {
  planLabel: string;
  quotaUnit: "usd" | "tokens" | "requests" | "credits" | "percent" | "";
  quotaLimit: string;
  resetCycle:
    | "hourly"
    | "rolling_5h"
    | "daily"
    | "weekly"
    | "monthly"
    | "billing_cycle"
    | "unknown";
};

function buildQuotaPayload(draft: QuotaDraft) {
  const trimmed = draft.quotaLimit.trim();
  const numericLimit = trimmed !== "" ? Number(trimmed) : null;
  if (numericLimit !== null && (!Number.isFinite(numericLimit) || numericLimit < 0)) {
    return { ok: false as const, error: "额度上限必须为非负数字" };
  }
  return {
    ok: true as const,
    payload: {
      planLabel: draft.planLabel.trim() || null,
      quotaUnit:
        numericLimit && numericLimit > 0 && draft.quotaUnit
          ? draft.quotaUnit
          : null,
      quotaLimit: numericLimit && numericLimit > 0 ? numericLimit : null,
      resetCycle: draft.resetCycle ?? "unknown",
    },
  };
}

export function QuotasSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
  onNavigateSection,
  onAutoSaveChange,
}: SettingsSectionComponentProps) {
  const { subscriptionUsage, setSubscriptionUsageSnapshot } = useStudio();
  const {
    canManage,
    dailyBudgetInput,
    setDailyBudgetInput,
    dailyBudgetError,
    setDailyBudgetError,
    modelFallbackPolicy,
    setModelFallbackPolicy,
    effectiveCooldowns,
    setCooldownsOverride,
    serverDraftRef,
    commitServerDraftPatch,
    flushPendingServerSave,
  } = useStudioServerSettings({ onAutoSaveChange, onNotice, onError });

  const canManageRef = useRef(canManage);
  canManageRef.current = canManage;
  const mountedRef = useRef(true);

  const [clearingCooldownPool, setClearingCooldownPool] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, QuotaDraft>>({});
  const quotaDraftsRef = useRef<Record<string, QuotaDraft>>({});
  const quotaTimersRef = useRef<Record<string, number>>({});
  const quotaSavedTimersRef = useRef<Record<string, number>>({});
  const quotaSeqRef = useRef<Record<string, number>>({});
  const quotaPendingRef = useRef<Record<string, boolean>>({});
  const quotaFailedRef = useRef<Record<string, boolean>>({});
  const [quotaSaveStates, setQuotaSaveStates] = useState<Record<string, AutoSaveState>>({});
  const [quotaValidationErrors, setQuotaValidationErrors] = useState<Record<string, string | null>>({});
  const [clearingQuotaProviderId, setClearingQuotaProviderId] = useState<string | null>(null);
  const [expandedQuotaOverrides, setExpandedQuotaOverrides] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof api.getQuotaCooldowns !== "function") return;
    let active = true;
    void api
      .getQuotaCooldowns()
      .then((res) => {
        if (active && res && Array.isArray(res.cooldowns)) {
          setCooldownsOverride(res.cooldowns);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [setCooldownsOverride]);

  useEffect(() => {
    if (!subscriptionUsage) return;
    setQuotaDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of subscriptionUsage.items) {
        if (item.kind !== "provider") continue;
        if (!next[item.providerId]) {
          const initial: QuotaDraft = {
            planLabel: item.planLabel ?? "",
            quotaUnit: item.quota.unit ?? "usd",
            quotaLimit:
              item.quota.limit !== null && item.quota.limit > 0
                ? String(item.quota.limit)
                : "",
            resetCycle: item.quota.resetCycle,
          };
          next[item.providerId] = initial;
          quotaDraftsRef.current[item.providerId] = initial;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [subscriptionUsage]);

  const commitProviderQuota = useCallback(
    async (providerId: string, draft: QuotaDraft, clear = false) => {
      if (!canManageRef.current) return;
      if (clear) {
        if (quotaTimersRef.current[providerId] !== undefined) {
          window.clearTimeout(quotaTimersRef.current[providerId]);
          delete quotaTimersRef.current[providerId];
        }
        quotaPendingRef.current[providerId] = false;
        setClearingQuotaProviderId(providerId);
      } else {
        const built = buildQuotaPayload(draft);
        if (!built.ok) {
          setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: built.error }));
          setQuotaSaveStates((prev) => ({
            ...prev,
            [providerId]: { status: "error", error: built.error },
          }));
          return;
        }
        setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: null }));
      }

      const seq = (quotaSeqRef.current[providerId] ?? 0) + 1;
      quotaSeqRef.current[providerId] = seq;
      quotaPendingRef.current[providerId] = false;
      if (quotaSavedTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaSavedTimersRef.current[providerId]);
        delete quotaSavedTimersRef.current[providerId];
      }
      if (mountedRef.current) {
        setQuotaSaveStates((prev) => ({
          ...prev,
          [providerId]: { status: "saving", error: null },
        }));
      }
      try {
        const body = clear
          ? {
              planLabel: null,
              quotaUnit: null,
              quotaLimit: null,
              resetCycle: "unknown" as const,
            }
          : (buildQuotaPayload(draft) as {
              ok: true;
              payload: {
                planLabel: string | null;
                quotaUnit: "usd" | "tokens" | "requests" | "credits" | "percent" | null;
                quotaLimit: number | null;
                resetCycle: QuotaDraft["resetCycle"];
              };
            }).payload;
        const res = await api.updateSubscriptionQuotaConfig(providerId, body);
        setSubscriptionUsageSnapshot(res.usage);
        if (clear) {
          const resetDraft: QuotaDraft = {
            planLabel: "",
            quotaUnit: "usd",
            quotaLimit: "",
            resetCycle: "unknown",
          };
          quotaDraftsRef.current[providerId] = resetDraft;
          if (mountedRef.current) {
            setQuotaDrafts((prev) => ({ ...prev, [providerId]: resetDraft }));
            setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: null }));
          }
        }
        if (quotaSeqRef.current[providerId] === seq) {
          delete quotaFailedRef.current[providerId];
          if (mountedRef.current) {
            setQuotaSaveStates((prev) => ({
              ...prev,
              [providerId]: { status: "saved", error: null },
            }));
            quotaSavedTimersRef.current[providerId] = window.setTimeout(() => {
              if (mountedRef.current && quotaSeqRef.current[providerId] === seq) {
                setQuotaSaveStates((prev) => ({
                  ...prev,
                  [providerId]: { status: "idle", error: null },
                }));
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
        }
      } catch (err) {
        if (quotaSeqRef.current[providerId] === seq) {
          quotaFailedRef.current[providerId] = true;
          const msg = err instanceof Error ? err.message : "保存订阅额度配置失败";
          if (mountedRef.current) {
            setQuotaSaveStates((prev) => ({
              ...prev,
              [providerId]: { status: "error", error: msg },
            }));
          }
        }
      } finally {
        if (clear && mountedRef.current) {
          setClearingQuotaProviderId(null);
        }
      }
    },
    [setSubscriptionUsageSnapshot],
  );

  const updateQuotaDraft = useCallback(
    (
      providerId: string,
      fallbackDraft: QuotaDraft,
      patch: Partial<QuotaDraft>,
      mode: "immediate" | "debounced",
    ) => {
      const current = quotaDraftsRef.current[providerId] ?? fallbackDraft;
      const nextDraft: QuotaDraft = { ...current, ...patch };
      quotaDraftsRef.current[providerId] = nextDraft;
      setQuotaDrafts((prev) => ({ ...prev, [providerId]: nextDraft }));

      if (quotaTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaTimersRef.current[providerId]);
        delete quotaTimersRef.current[providerId];
      }

      if (mode === "immediate") {
        void commitProviderQuota(providerId, nextDraft, false);
      } else {
        const check = buildQuotaPayload(nextDraft);
        if (!check.ok) {
          quotaPendingRef.current[providerId] = false;
          setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: check.error }));
          setQuotaSaveStates((prev) => ({
            ...prev,
            [providerId]: { status: "error", error: check.error },
          }));
          return;
        }
        setQuotaValidationErrors((prev) => ({ ...prev, [providerId]: null }));
        quotaPendingRef.current[providerId] = true;
        quotaTimersRef.current[providerId] = window.setTimeout(() => {
          delete quotaTimersRef.current[providerId];
          void commitProviderQuota(
            providerId,
            quotaDraftsRef.current[providerId] ?? nextDraft,
            false,
          );
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [commitProviderQuota],
  );

  const flushProviderQuota = useCallback(
    (providerId: string) => {
      if (quotaTimersRef.current[providerId] !== undefined) {
        window.clearTimeout(quotaTimersRef.current[providerId]);
        delete quotaTimersRef.current[providerId];
      }
      if (quotaPendingRef.current[providerId] && quotaDraftsRef.current[providerId]) {
        void commitProviderQuota(
          providerId,
          quotaDraftsRef.current[providerId]!,
          false,
        );
      }
    },
    [commitProviderQuota],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      for (const [providerId, timerId] of Object.entries(quotaTimersRef.current)) {
        window.clearTimeout(timerId);
        if (quotaPendingRef.current[providerId] && canManageRef.current) {
          const draft = quotaDraftsRef.current[providerId];
          if (draft) {
            const built = buildQuotaPayload(draft);
            if (built.ok) {
              void api
                .updateSubscriptionQuotaConfig(providerId, built.payload)
                .catch(() => undefined);
            }
          }
        }
      }
      for (const timerId of Object.values(quotaSavedTimersRef.current)) {
        window.clearTimeout(timerId);
      }
      mountedRef.current = false;
    };
  }, []);

  const providerItems =
    subscriptionUsage?.items.filter((i) => i.kind === "provider") ?? [];

  return (
    <>
      <SettingsSection
        id="subscription-quota-config"
        testId="settings-subscription-quotas-card"
        title="订阅额度"
        help={UI_HELP_COPY.subscriptionQuota}
        highlighted={highlightedAnchor === "subscription-quota-config"}
      >
        {providerItems.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
            暂无已启用的订阅提供方
          </div>
        ) : (
          providerItems.map((item) => {
            const draft = quotaDrafts[item.providerId] ?? {
              planLabel: item.planLabel ?? "",
              quotaUnit:
                item.quota.unit && item.quota.unit !== "percent"
                  ? item.quota.unit
                  : "usd",
              quotaLimit:
                item.quota.source === "local_budget" &&
                item.quota.limit !== null &&
                item.quota.limit > 0
                  ? String(item.quota.limit)
                  : "",
              resetCycle: item.quota.resetCycle,
            };
            const quotaState = quotaSaveStates[item.providerId] ?? {
              status: "idle" as const,
              error: null,
            };
            const quotaValidationErr = quotaValidationErrors[item.providerId] ?? null;
            const isClearingThis = clearingQuotaProviderId === item.providerId;
            const remainingPct = getRemainingPercent(item.quota);
            const isAutoMetered =
              item.quota.source === "provider_api" ||
              item.quota.source === "cli_probe";
            const showOverrideControls =
              !isAutoMetered || Boolean(expandedQuotaOverrides[item.providerId]);

            return (
              <div
                key={item.providerId}
                data-testid={`settings-quota-row-${item.providerId}`}
                className="px-4 py-3 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] font-medium text-[var(--foreground,var(--gs-text))]">
                    {item.displayName}
                    <span className="ml-1.5 font-mono text-[11px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {item.providerId}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] tabular-nums ${
                        remainingPct === 0
                          ? "font-medium text-[var(--warning,var(--gs-warning))]"
                          : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                      }`}
                    >
                      <StatusDot
                        tone={
                          remainingPct === 0
                            ? "warning"
                            : remainingPct !== null && remainingPct > 20
                              ? "success"
                              : "neutral"
                        }
                        size={6}
                      />
                      <span>
                        {item.quota.levelLabel}
                        {remainingPct !== null ? ` · 剩 ${remainingPct}%` : ""}
                        {" · "}
                        {getQuotaSourceLabel(item.quota.source)}
                      </span>
                    </span>
                    {isAutoMetered && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setExpandedQuotaOverrides((prev) => ({
                            ...prev,
                            [item.providerId]: !showOverrideControls,
                          }))
                        }
                      >
                        {showOverrideControls ? "收起" : "自定义上限"}
                      </Button>
                    )}
                  </div>
                </div>

                {showOverrideControls && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      disabled={!canManage}
                      aria-label={`${item.displayName} 套餐名称`}
                      placeholder="套餐"
                      value={draft.planLabel}
                      onChange={(e) =>
                        updateQuotaDraft(
                          item.providerId,
                          draft,
                          { planLabel: e.target.value },
                          "debounced",
                        )
                      }
                      onBlur={() => flushProviderQuota(item.providerId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          flushProviderQuota(item.providerId);
                        }
                      }}
                      className="gs-input h-7 w-36 rounded-lg border px-2 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      step="any"
                      disabled={!canManage}
                      data-testid={`settings-quota-limit-${item.providerId}`}
                      aria-label={`${item.displayName} 周期上限`}
                      placeholder="上限"
                      value={draft.quotaLimit}
                      onChange={(e) =>
                        updateQuotaDraft(
                          item.providerId,
                          draft,
                          { quotaLimit: e.target.value },
                          "debounced",
                        )
                      }
                      onBlur={() => flushProviderQuota(item.providerId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          flushProviderQuota(item.providerId);
                        }
                      }}
                      className="gs-input h-7 w-24 rounded-lg border px-2 text-xs tabular-nums"
                    />
                    <StudioSelect
                      disabled={!canManage}
                      ariaLabel={`${item.displayName} 计量单位`}
                      value={draft.quotaUnit || "usd"}
                      size="sm"
                      onChange={(val) =>
                        updateQuotaDraft(
                          item.providerId,
                          draft,
                          { quotaUnit: val as QuotaDraft["quotaUnit"] },
                          "immediate",
                        )
                      }
                      options={[
                        { value: "usd", label: "USD" },
                        { value: "requests", label: "次" },
                        { value: "tokens", label: "Tokens" },
                        { value: "credits", label: "积分" },
                      ]}
                      className="w-24"
                    />
                    <StudioSelect
                      disabled={!canManage}
                      ariaLabel={`${item.displayName} 重置周期`}
                      value={draft.resetCycle}
                      size="sm"
                      onChange={(val) =>
                        updateQuotaDraft(
                          item.providerId,
                          draft,
                          { resetCycle: val as QuotaDraft["resetCycle"] },
                          "immediate",
                        )
                      }
                      options={[
                        { value: "daily", label: "每日" },
                        { value: "weekly", label: "每周" },
                        { value: "monthly", label: "每月" },
                        { value: "rolling_5h", label: "5 小时" },
                        { value: "hourly", label: "每小时" },
                        { value: "billing_cycle", label: "账单周期" },
                        { value: "unknown", label: "未知" },
                      ]}
                      className="w-28"
                    />
                    {canManage && (
                      <div className="flex items-center gap-2 ml-auto">
                        <span
                          data-testid={`settings-quota-status-${item.providerId}`}
                          aria-live="polite"
                          className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted"
                        >
                          {quotaState.status === "saving" && (
                            <>
                              <StudioIcon name="loader" size="xs" spin />
                              <span>保存中…</span>
                            </>
                          )}
                          {quotaState.status === "saved" && (
                            <>
                              <StudioIcon name="check" size="xs" />
                              <span>已自动保存</span>
                            </>
                          )}
                          {quotaState.status === "error" && (
                            <span className="inline-flex items-center gap-1.5 text-[var(--gs-danger)]">
                              <span>
                                {quotaValidationErr ?? `保存失败：${quotaState.error}`}
                              </span>
                              {!quotaValidationErr && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  testId={`settings-quota-retry-${item.providerId}`}
                                  onClick={() =>
                                    void commitProviderQuota(
                                      item.providerId,
                                      quotaDraftsRef.current[item.providerId] ?? draft,
                                      false,
                                    )
                                  }
                                >
                                  重试
                                </Button>
                              )}
                            </span>
                          )}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isClearingThis || quotaState.status === "saving"}
                          onClick={() =>
                            void commitProviderQuota(item.providerId, draft, true)
                          }
                        >
                          清除
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection
        id="settings-quota-cooldowns-section"
        testId="settings-quota-cooldowns-card"
        title="限额冷却池"
        help={UI_HELP_COPY.quotaCooldownPool}
        highlighted={highlightedAnchor === "settings-quota-cooldowns-section"}
      >
        {effectiveCooldowns.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
            当前无处于冷却期的订阅池
          </div>
        ) : (
          effectiveCooldowns.map((cd) => {
            const remainMin = Math.max(
              1,
              Math.ceil((cd.cooldownUntil - Date.now()) / 60_000),
            );
            return (
              <div
                key={cd.quotaPoolKey}
                data-testid={`settings-cooldown-row-${cd.quotaPoolKey}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono font-medium text-[var(--gs-text-strong)] truncate">
                      {cd.quotaPoolKey}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--warning,var(--gs-warning))]">
                      <StatusDot tone="warning" size={6} />
                      <span>约 {remainMin} 分钟</span>
                    </span>
                    {cd.resetHint && (
                      <span className="text-[11px] gs-text-muted">
                        {cd.resetHint}
                      </span>
                    )}
                  </div>
                  {cd.lastError && (
                    <div className="text-[11px] gs-text-muted truncate">
                      {cd.lastError}
                    </div>
                  )}
                </div>
                {canManage && (
                  <Button
                    variant="ghost"
                    size="sm"
                    testId={`settings-quota-cooldown-reset-${cd.quotaPoolKey}`}
                    disabled={clearingCooldownPool === cd.quotaPoolKey}
                    onClick={async () => {
                      if (typeof api.clearQuotaCooldown !== "function") return;
                      setClearingCooldownPool(cd.quotaPoolKey);
                      try {
                        const res = await api.clearQuotaCooldown(cd.quotaPoolKey);
                        setCooldownsOverride(res.cooldowns);
                        if (typeof api.getSubscriptionUsage === "function") {
                          const usageRes = await api.getSubscriptionUsage();
                          if (usageRes?.usage) {
                            setSubscriptionUsageSnapshot(usageRes.usage);
                          }
                        }
                        onNotice(`已解除订阅池「${cd.quotaPoolKey}」冷却。`);
                      } catch (err) {
                        onError(err instanceof Error ? err.message : "解除冷却失败");
                      } finally {
                        setClearingCooldownPool(null);
                      }
                    }}
                  >
                    {clearingCooldownPool === cd.quotaPoolKey ? "解除中…" : "解除冷却"}
                  </Button>
                )}
              </div>
            );
          })
        )}
      </SettingsSection>

      <div className="space-y-6">
        <SettingsSection
          id="settings-budget-section"
          testId="settings-budget-card"
          title="预算控制"
          highlighted={highlightedAnchor === "settings-budget-section"}
        >
          <SettingsRow
            label="每日预算 (USD)"
            help={UI_HELP_COPY.dailyBudget}
            hint={
              dailyBudgetError ? (
                <span
                  data-testid="settings-daily-budget-error"
                  className="text-[var(--gs-danger)]"
                >
                  {dailyBudgetError}
                </span>
              ) : undefined
            }
          >
            <input
              type="number"
              data-testid="settings-daily-budget-input"
              aria-label="每日预算 USD"
              step="0.5"
              min={0}
              max={10000}
              disabled={!canManage}
              value={dailyBudgetInput}
              onChange={(e) => {
                const raw = e.target.value;
                setDailyBudgetInput(raw);
                if (raw.trim() === "") {
                  setDailyBudgetError(null);
                  commitServerDraftPatch({ dailyBudgetUsd: 0 }, "debounced");
                  return;
                }
                const num = Number(raw);
                if (!Number.isFinite(num) || num < 0 || num > 10000) {
                  setDailyBudgetError("请输入 0 ~ 10000 之间的数字");
                  return;
                }
                setDailyBudgetError(null);
                commitServerDraftPatch({ dailyBudgetUsd: num }, "debounced");
              }}
              onBlur={() => {
                if (!dailyBudgetError) {
                  flushPendingServerSave();
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!dailyBudgetError) {
                    flushPendingServerSave();
                  }
                }
              }}
              className="gs-input h-8 w-28 rounded-[7px] px-2.5 text-right text-base sm:text-xs tabular-nums"
            />
          </SettingsRow>
          <SettingsRow
            label="单机器人每日预算与安全护栏"
            hint="单机器人每日 Token 与美元上限（默认不限，仅拦截后台自动回合）"
          >
            <Button
              variant="ghost"
              size="md"
              trailingIcon="arrow-right"
              testId="settings-goto-bot-guardrails"
              onClick={() =>
                onNavigateSection("templates", "settings-members-guardrails-section")
              }
            >
              前往协作安全护栏
            </Button>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection
          id="settings-model-failover-section"
          testId="settings-model-failover-card"
          title="回退与容灾策略"
          highlighted={highlightedAnchor === "settings-model-failover-section"}
        >
          <SettingsRow
            label="启用限额自动回退"
            help={UI_HELP_COPY.quotaFailover}
            helpTestId="settings-help-quota-failover"
          >
            <SettingsSwitch
              testId="settings-failover-enabled"
              ariaLabel="启用限额自动回退"
              checked={modelFallbackPolicy.enabled}
              disabled={!canManage}
              onChange={(checked) => {
                const next = {
                  ...serverDraftRef.current.modelFallbackPolicy,
                  enabled: checked,
                };
                setModelFallbackPolicy(next);
                commitServerDraftPatch({ modelFallbackPolicy: next });
              }}
            />
          </SettingsRow>

          <SettingsRow
            label="余量预警阈值"
            help={UI_HELP_COPY.quotaAlertThreshold}
          >
            <StudioSelect
              ariaLabel="余量预警阈值"
              testId="settings-failover-safety-buffer"
              value={String(modelFallbackPolicy.safetyBufferPercent)}
              disabled={!canManage || !modelFallbackPolicy.enabled}
              tabularNums
              onChange={(val) => {
                const next = {
                  ...serverDraftRef.current.modelFallbackPolicy,
                  safetyBufferPercent: Number(val),
                };
                setModelFallbackPolicy(next);
                commitServerDraftPatch({ modelFallbackPolicy: next });
              }}
              options={[
                { value: "0", label: "0%（耗尽后切换）" },
                { value: "5", label: "5%（推荐）" },
                { value: "10", label: "10%" },
                { value: "15", label: "15%" },
              ]}
              className="w-full sm:w-[180px] max-w-full min-w-0"
            />
          </SettingsRow>

          <SettingsRow
            label="能力矩阵与调度偏好"
            hint="难度底线、向上借档、同款跨 CLI 接力、连续 429 冷却及固定总控已收口至「CLI 与模型」"
          >
            <Button
              variant="ghost"
              size="md"
              trailingIcon="arrow-right"
              testId="settings-goto-capability-matrix"
              onClick={() =>
                onNavigateSection("models", "settings-capability-matrix-section")
              }
            >
              前往能力矩阵与调度偏好
            </Button>
          </SettingsRow>
        </SettingsSection>
      </div>
    </>
  );
}
