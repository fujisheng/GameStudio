import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "./icons";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import {
  type SubscriptionQuotaItem,
  type SubscriptionUsageSummary,
  type UsageRangeLevel,
} from "@gamestudio/protocol";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import {
  formatCompactNumber,
  formatItemRemainingShort,
  formatQuotaValue,
  formatResetCountdown,
  formatResetCycleLabel,
  formatUpdatedClock,
  getIndicatorSummaryText,
  getQuotaSourceLabel,
  getRemainingPercent,
  getRemainingProgressTier,
  resolveSubscriptionIconName,
  selectTriggerSubscriptionItems,
} from "../lib/subscription-usage-ui";

export interface SubscriptionQuotaEntryProps {
  usage: SubscriptionUsageSummary | null;
  loading: boolean;
  error: string | null;
  open: boolean;
  suppressHover?: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: (forceRefresh?: boolean) => Promise<void> | void;
  onOpenQuotaSettings: () => void;
  onClearCooldown?: (poolKey: string) => Promise<void> | void;
  variant?: "sidebar" | "compact";
  testIdPrefix?: string;
}

const POPOVER_ID = "subscription-quota-popover";
const DESKTOP_POPOVER_WIDTH = 368;
const VIEWPORT_MARGIN = 10;
const HOVER_CLOSE_DELAY_MS = 180;
const DIAL_RADIUS = 7.5;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;

function describePieSector(
  cx: number,
  cy: number,
  r: number,
  fraction: number,
): string {
  const angle = fraction * 2 * Math.PI;
  const startY = Number((cy - r).toFixed(2));
  const endAngle = -Math.PI / 2 + angle;
  const endX = Number((cx + r * Math.cos(endAngle)).toFixed(2));
  const endY = Number((cy + r * Math.sin(endAngle)).toFixed(2));
  const largeArcFlag = fraction > 0.5 ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${startY} A ${r} ${r} 0 ${largeArcFlag} 1 ${endX} ${endY} Z`;
}

function QuotaCooldownDial({
  level,
  remainingRatio,
  loading,
  testId,
}: {
  level: UsageRangeLevel;
  remainingRatio: number | null;
  loading?: boolean;
  testId?: string;
}) {
  const ratioAttr =
    remainingRatio !== null && Number.isFinite(remainingRatio)
      ? remainingRatio.toFixed(2)
      : "unknown";
  const clamped =
    remainingRatio !== null && Number.isFinite(remainingRatio)
      ? Math.max(0, Math.min(1, remainingRatio))
      : null;

  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 20 20"
      fill="none"
      data-testid={testId}
      data-level={level}
      data-remaining-ratio={ratioAttr}
      aria-hidden="true"
      className={`gs-quota-dial ${loading ? "animate-pulse" : ""}`}
    >
      {clamped === null ? (
        <circle
          cx="10"
          cy="10"
          r="7.2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2.6 2.4"
          opacity="0.52"
        />
      ) : (
        <>
          <circle
            cx="10"
            cy="10"
            r={DIAL_RADIUS}
            stroke="currentColor"
            strokeWidth="1.4"
            opacity="0.22"
          />
          {clamped >= 0.995 ? (
            <circle
              cx="10"
              cy="10"
              r="5.6"
              fill="currentColor"
              opacity="0.24"
            />
          ) : clamped > 0.005 ? (
            <path
              d={describePieSector(10, 10, 5.6, clamped)}
              fill="currentColor"
              opacity="0.24"
            />
          ) : (
            <circle
              cx="10"
              cy="10"
              r="1.4"
              fill="currentColor"
              opacity="0.45"
            />
          )}
          {clamped > 0.005 && (
            <circle
              cx="10"
              cy="10"
              r={DIAL_RADIUS}
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeDasharray={`${DIAL_CIRCUMFERENCE.toFixed(2)} ${DIAL_CIRCUMFERENCE.toFixed(2)}`}
              strokeDashoffset={(DIAL_CIRCUMFERENCE * (1 - clamped)).toFixed(2)}
              transform="rotate(-90 10 10)"
              opacity="0.86"
            />
          )}
        </>
      )}
    </svg>
  );
}

function resolveRemainingBarWidth(remainingPercent: number | null): number {
  if (remainingPercent === null || !Number.isFinite(remainingPercent)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(100, remainingPercent));
  if (clamped === 0) return 0;
  return Math.max(4, clamped);
}

function SubscriptionItemCard({ item }: { item: SubscriptionQuotaItem }) {
  const remainingPct = getRemainingPercent(item.quota);
  const itemTier = getRemainingProgressTier(remainingPct, item.quota.level);
  const iconName = resolveSubscriptionIconName(item);
  const isMeasurable = remainingPct !== null;
  const remainingShort = formatItemRemainingShort(item);
  const remainingBarPct = resolveRemainingBarWidth(remainingPct);
  const resetText = formatResetCycleLabel(
    item.quota.resetCycle,
    item.quota.resetAt,
  );
  const sourceLabel = getQuotaSourceLabel(item.quota.source);
  const windows = item.quota.windows ?? [];
  const hasMultiWindows = isMeasurable && windows.length > 0;

  return (
    <div
      data-testid={`quota-item-${item.id}`}
      data-level={itemTier}
      className="gs-quota-card rounded-xl px-3 py-2.5 space-y-2.5"
    >
      {/* Card Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="gs-quota-provider-badge mt-0.5" aria-hidden="true">
            <StudioIcon name={iconName} size="md" weight="duotone" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--gs-text)]">
                {item.displayName}
              </span>
              {item.roles.includes("coordinator") && (
                <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-[1px] text-[9.5px] font-medium gs-text-secondary shrink-0">
                  总控
                </span>
              )}
              {item.roles.includes("worker") && (
                <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-[1px] text-[9.5px] font-medium gs-text-secondary shrink-0">
                  Worker
                </span>
              )}
            </div>
            {(item.planLabel || item.activeModel) && (
              <div className="mt-0.5 flex min-w-0 overflow-hidden items-center gap-1.5 text-[10.5px] gs-text-muted">
                {item.planLabel && <span className="min-w-0 truncate">{item.planLabel}</span>}
                {item.planLabel && item.activeModel && (
                  <span aria-hidden="true" className="shrink-0">·</span>
                )}
                {item.activeModel && (
                  <span className="min-w-0 font-mono text-[10px] truncate">
                    {item.activeModel}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          <div
            data-testid={`quota-item-remaining-${item.id}`}
            className="text-[13px] font-semibold leading-none tabular-nums tracking-[-0.01em] text-[var(--gs-text)]"
          >
            {isMeasurable ? `剩余 ${remainingShort}` : "未知"}
          </div>
          <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-[1px] text-[9.5px] font-medium gs-text-muted shrink-0">
            {item.quota.levelLabel}
          </span>
        </div>
      </div>

      {/* Quota Progress Section */}
      {hasMultiWindows ? (
        <div className="gs-quota-windows-panel rounded-lg p-2.5 space-y-2">
          {windows.map((win) => {
            const winTier = getRemainingProgressTier(
              win.remainingPercent,
              win.level,
            );
            const winRemainingBarPct = resolveRemainingBarWidth(
              win.remainingPercent,
            );
            const countdown = formatResetCountdown(win.resetAt);
            return (
              <div
                key={win.id}
                data-testid={`quota-window-${item.id}-${win.id}`}
                data-level={winTier}
                className="space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate font-medium text-[var(--gs-text-secondary)]">
                      {win.label}
                    </span>
                    {countdown && (
                      <span className="rounded bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-1 py-0 text-[9.5px] gs-text-muted shrink-0">
                        {countdown}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-semibold text-[var(--gs-text-secondary)]">
                    剩 {win.remainingPercent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${item.displayName} ${win.label} 剩余额度`}
                  aria-valuenow={Math.max(0, Math.min(100, win.remainingPercent))}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="gs-quota-bar"
                >
                  <div
                    data-level={winTier}
                    className="gs-quota-bar-fill"
                    style={{ width: `${winRemainingBarPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : isMeasurable ? (
        <div className="space-y-1.5">
          <div
            data-testid={`quota-bar-${item.id}`}
            role="progressbar"
            aria-label={`${item.displayName} 剩余额度`}
            aria-valuenow={remainingPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="gs-quota-bar"
          >
            <div
              data-level={itemTier}
              className="gs-quota-bar-fill"
              style={{ width: `${remainingBarPct}%` }}
            />
          </div>

          {item.quota.unit !== "percent" && item.quota.limit !== null && (
            <div className="flex items-center justify-between gap-2 text-[10.5px] gs-text-muted tabular-nums">
              <span>
                周期上限 {formatQuotaValue(item.quota.limit, item.quota.unit)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div
            data-testid={`quota-bar-unknown-${item.id}`}
            className="gs-quota-bar gs-quota-bar-unknown"
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="gs-text-muted">额度未知 / 不可用</span>
            <span className="rounded bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0 text-[9.5px] gs-text-muted shrink-0">
              {sourceLabel}
            </span>
          </div>
          {item.quota.note && (
            <div className="text-[10px] leading-relaxed gs-text-muted">
              {item.quota.note}
            </div>
          )}
        </div>
      )}

      {/* Card Footer Meta Row */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-[var(--gs-hairline)] pt-2 text-[10px] gs-text-muted tabular-nums">
        <span className="inline-flex items-center gap-1.5 flex-wrap">
          <span>今日 {item.localUsage.todayRuns} 次</span>
          {item.localUsage.activeRuns > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--gs-text-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe" />
              {item.localUsage.activeRuns} 运行中
            </span>
          )}
          {item.localUsage.todayTokens > 0 && (
            <span>· {formatCompactNumber(item.localUsage.todayTokens)} tok</span>
          )}
          {item.localUsage.todayCostUsd > 0 && (
            <span>· ${item.localUsage.todayCostUsd.toFixed(2)}</span>
          )}
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0 max-w-full">
          {isMeasurable && (
            <span className="rounded bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0 text-[9.5px] shrink-0">
              {sourceLabel}
            </span>
          )}
          <span className="truncate">{resetText}</span>
        </span>
      </div>
    </div>
  );
}

export function SubscriptionQuotaEntry({
  usage,
  loading,
  error,
  open,
  suppressHover = false,
  onOpenChange,
  onRefresh,
  onOpenQuotaSettings,
  onClearCooldown,
  variant = "sidebar",
  testIdPrefix = "subscription-quota",
}: SubscriptionQuotaEntryProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const prevOpenRef = useRef(open);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [clearingPoolKey, setClearingPoolKey] = useState<string | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({});
  const { scrollRef: quotaCardsScrollRef } = useScrollFeather<HTMLDivElement>();

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  useEffect(() => {
    if (suppressHover) {
      clearCloseTimer();
      setHoverOpen(false);
    }
  }, [suppressHover, clearCloseTimer]);

  useEffect(() => {
    if (prevOpenRef.current && !open) {
      clearCloseTimer();
      setHoverOpen(false);
    }
    prevOpenRef.current = open;
  }, [open, clearCloseTimer]);

  const effectiveOpen = (open || hoverOpen) && !suppressHover;
  const presence = useAnimatedPresence(effectiveOpen, MOTION_DURATIONS.fast);

  const overallLevel: UsageRangeLevel = usage?.overall.level ?? "unknown";
  const remainingRatio =
    usage?.overall.ratio !== null &&
    usage?.overall.ratio !== undefined &&
    Number.isFinite(usage.overall.ratio)
      ? Math.max(0, Math.min(1, 1 - usage.overall.ratio))
      : null;
  const summaryText = getIndicatorSummaryText(usage, loading, error);

  const orderedPopoverItems = selectTriggerSubscriptionItems(
    usage?.items ?? [],
    (usage?.items ?? []).length,
  ).visible;

  const updatePopoverPosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === "undefined") {
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.min(DESKTOP_POPOVER_WIDTH, vw - VIEWPORT_MARGIN * 2);

    if (variant === "compact") {
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rect.right - width, vw - width - VIEWPORT_MARGIN),
      );
      const top = Math.min(rect.bottom + 8, vh - 120);
      setPopoverStyle({
        position: "fixed",
        left,
        top,
        width,
        transformOrigin: "top right",
      });
      return;
    }

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.right - width, vw - width - VIEWPORT_MARGIN),
    );
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    if (spaceAbove >= 220 || rect.top > vh / 2) {
      const bottom = Math.max(VIEWPORT_MARGIN, vh - rect.top + 8);
      setPopoverStyle({
        position: "fixed",
        left,
        bottom,
        width,
        transformOrigin: "bottom left",
      });
    } else {
      const top = Math.min(rect.bottom + 8, vh - 140);
      setPopoverStyle({
        position: "fixed",
        left,
        top,
        width,
        transformOrigin: "top left",
      });
    }
  }, [variant]);

  useLayoutEffect(() => {
    if (!effectiveOpen) return;
    updatePopoverPosition();
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [effectiveOpen, updatePopoverPosition]);

  const closeAll = useCallback(() => {
    clearCloseTimer();
    setHoverOpen(false);
    onOpenChange(false);
  }, [clearCloseTimer, onOpenChange]);

  useEffect(() => {
    if (!effectiveOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closeAll();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeAll();
        triggerRef.current?.focus();
      }
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [effectiveOpen, closeAll]);

  const handleMouseEnter = () => {
    clearCloseTimer();
    if (suppressHover) return;
    setHoverOpen(true);
    if (!usage && !loading) {
      void onRefresh(false);
    }
  };

  const handleMouseLeave = () => {
    clearCloseTimer();
    if (open) return;
    if (typeof window === "undefined") {
      setHoverOpen(false);
      return;
    }
    closeTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh(true);
    } finally {
      setRefreshing(false);
    }
  };

  const triggerLabel = `订阅额度与使用量：${summaryText}`;

  const popoverNode = presence.mounted ? (
    <div
      ref={popoverRef}
      id={POPOVER_ID}
      data-testid={`${testIdPrefix}-popover`}
      data-motion-state={presence.phase}
      role="dialog"
      aria-modal="false"
      aria-label="订阅额度与使用量概览"
      style={popoverStyle}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="gs-quota-popover z-50 overflow-hidden rounded-[12px] border text-xs"
    >
      {/* Header */}
      <div className="gs-quota-popover-header flex items-center justify-between gap-2 px-3.5 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="gs-quota-provider-badge" aria-hidden="true">
            <QuotaCooldownDial
              level={overallLevel}
              remainingRatio={remainingRatio}
              loading={loading && !usage}
            />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-[13.5px] tracking-[-0.015em] text-[var(--gs-text-strong)] truncate">
                订阅额度
              </span>
              <StudioHelpTip
                testId="quota-popover-help"
                title={UI_HELP_COPY.subscriptionQuota.title}
                content={UI_HELP_COPY.subscriptionQuota.body}
              />
              {usage && (
                <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-[1px] text-[10px] font-medium gs-text-secondary shrink-0">
                  {usage.overall.label}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[10.5px] gs-text-muted truncate tabular-nums">
              {usage
                ? `共 ${usage.overall.enabledCount} 项已启用订阅`
                : loading
                  ? "正在同步各订阅剩余额度"
                  : "悬停或点击查看实时额度"}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            data-testid="quota-popover-refresh-button"
            aria-label="刷新订阅额度"
            title="刷新订阅额度与本地用量"
            disabled={refreshing || loading}
            onClick={() => void handleManualRefresh()}
            className="gs-icon-btn rounded-lg p-1.5 gs-text-muted disabled:opacity-50"
          >
            <StudioIcon name="refresh" size="sm" spin={refreshing || loading} />
          </button>
          <button
            type="button"
            data-testid="quota-popover-close-button"
            aria-label="关闭额度概览"
            onClick={() => {
              closeAll();
              triggerRef.current?.focus();
            }}
            className="gs-icon-btn rounded-lg p-1.5 gs-text-muted"
          >
            <StudioIcon name="close" size="sm" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-3">
        {loading && !usage ? (
          <div
            data-testid="quota-popover-loading"
            className="space-y-2.5 py-0.5"
          >
            <div className="grid grid-cols-2 gap-2">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="gs-quota-metric-tile rounded-xl p-2 space-y-1.5 animate-pulse"
                >
                  <div className="h-2.5 w-10 rounded bg-[var(--gs-surface-hover)]" />
                  <div className="h-3.5 w-12 rounded bg-[var(--gs-surface-hover)]" />
                </div>
              ))}
            </div>
            <div className="gs-quota-card rounded-xl p-3 space-y-2.5 animate-pulse">
              <div className="flex items-center gap-2.5">
                <div className="h-7 w-7 rounded-lg bg-[var(--gs-surface-hover)]" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-3 w-28 rounded bg-[var(--gs-surface-hover)]" />
                  <div className="h-2 w-20 rounded bg-[var(--gs-surface-hover)]" />
                </div>
              </div>
              <div className="h-2 w-full rounded-full bg-[var(--gs-surface-hover)]" />
            </div>
            <div className="text-center text-[11px] gs-text-muted">
              正在汇总订阅额度与本机用量…
            </div>
          </div>
        ) : error && !usage ? (
          <div
            data-testid="quota-popover-error"
            className="gs-callout gs-callout-warning rounded-xl p-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2 text-[11.5px] leading-snug text-[var(--gs-text-secondary)]">
              <StudioIcon name="alert-circle" size="sm" tone="muted" className="mt-0.5" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              className="gs-btn-ghost inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium"
            >
              <StudioIcon name="refresh" size="xs" />
              <span>重试拉取</span>
            </button>
          </div>
        ) : !usage || (usage.items.length === 0 && (usage.quotaCooldowns?.length ?? 0) === 0) ? (
          <div
            data-testid="quota-popover-empty"
            className="gs-quota-windows-panel rounded-xl p-5 text-center space-y-2.5"
          >
            <div className="mx-auto gs-empty-medallion">
              <StudioIcon name="sliders" size="md" tone="muted" />
            </div>
            <div className="text-[12.5px] font-semibold text-[var(--gs-text)]">
              暂未检测到已启用的订阅
            </div>
            <p className="text-[11px] gs-text-muted leading-relaxed">
              请在设置中心检查订阅 CLI 或登记周期预算上限。
            </p>
            <button
              type="button"
              onClick={() => {
                closeAll();
                onOpenQuotaSettings();
              }}
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[11.5px] font-medium"
            >
              <StudioIcon name="sliders" size="xs" tone="on-accent" />
              <span>前往设置</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {error && (
              <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px] text-[var(--gs-text-secondary)]">
                最近刷新失败：{error}（当前展示上次快照）
              </div>
            )}

            {/* Compact Telemetry Summary Strip */}
            {orderedPopoverItems.length > 1 &&
              (() => {
                const showCostTile =
                  usage.overall.totalTodayCostUsd > 0 ||
                  usage.overall.totalTodayTokens > 0;
                return (
                  <div
                    data-testid="quota-popover-summary-strip"
                    className={`grid gap-2 tabular-nums ${
                      showCostTile ? "grid-cols-2" : "grid-cols-1"
                    }`}
                  >
                    <div className="gs-quota-metric-tile rounded-xl px-2.5 py-1.5">
                      <div className="text-[10px] gs-text-muted">今日调用</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold leading-tight text-[var(--gs-text)]">
                        <span>{usage.overall.totalTodayRuns} 次</span>
                        {usage.overall.totalActiveRuns > 0 && (
                          <span
                            title={`${usage.overall.totalActiveRuns} 个任务运行中`}
                            className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe shrink-0"
                          />
                        )}
                      </div>
                    </div>
                    {showCostTile && (
                      <div className="gs-quota-metric-tile rounded-xl px-2.5 py-1.5">
                        <div className="text-[10px] gs-text-muted">今日消耗</div>
                        <div className="mt-0.5 text-[12.5px] font-semibold leading-tight text-[var(--gs-text)] truncate">
                          {usage.overall.totalTodayCostUsd > 0
                            ? `$${usage.overall.totalTodayCostUsd.toFixed(2)}`
                            : `${formatCompactNumber(usage.overall.totalTodayTokens)} tok`}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Per-Subscription Detail Cards */}
            {orderedPopoverItems.length > 0 && (
              <div
                ref={quotaCardsScrollRef}
                className="max-h-[min(340px,50dvh)] overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather space-y-2 pr-0.5"
              >
                {orderedPopoverItems.map((item) => (
                  <SubscriptionItemCard key={item.id} item={item} />
                ))}
              </div>
            )}

            {/* Active Quota Cooldown Pools */}
            {(usage.quotaCooldowns?.length ?? 0) > 0 && (
              <div
                data-testid="quota-cooldowns-section"
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold text-[var(--gs-text-strong)]">
                  <span className="inline-flex items-center gap-1">
                    <span>限额冷却池</span>
                    <StudioHelpTip
                      testId="quota-cooldown-help"
                      title={UI_HELP_COPY.quotaCooldownPool.title}
                      content={UI_HELP_COPY.quotaCooldownPool.body}
                    />
                  </span>
                  <span className="gs-text-muted tabular-nums">
                    {usage.quotaCooldowns!.length} 项
                  </span>
                </div>
                <div className="space-y-1.5">
                  {usage.quotaCooldowns!.map((cd) => {
                    const remainMin = Math.max(
                      1,
                      Math.ceil((cd.cooldownUntil - Date.now()) / 60_000),
                    );
                    return (
                      <div
                        key={cd.quotaPoolKey}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1.5 text-[10.5px]"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-medium text-[var(--gs-text)] truncate">
                            {cd.quotaPoolKey}
                          </div>
                          <div className="text-[10px] gs-text-muted truncate">
                            约 {remainMin} 分钟后解除
                            {cd.resetHint ? ` · ${cd.resetHint}` : ""}
                          </div>
                        </div>
                        {onClearCooldown && (
                          <button
                            type="button"
                            data-testid={`quota-cooldown-reset-${cd.quotaPoolKey}`}
                            disabled={clearingPoolKey === cd.quotaPoolKey}
                            onClick={async () => {
                              setClearingPoolKey(cd.quotaPoolKey);
                              try {
                                await onClearCooldown(cd.quotaPoolKey);
                              } finally {
                                setClearingPoolKey(null);
                              }
                            }}
                            className="gs-btn-ghost shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-medium disabled:opacity-50"
                          >
                            {clearingPoolKey === cd.quotaPoolKey
                              ? "重置中…"
                              : "重置冷却"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="gs-quota-popover-footer px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0 text-[10.5px] gs-text-muted">
        <span className="inline-flex min-w-0 overflow-hidden items-center gap-1.5 tabular-nums">
          <StudioIcon name="clock" size="xs" tone="muted" className="shrink-0" />
          <span className="min-w-0 truncate">
            {usage
              ? `更新于 ${formatUpdatedClock(usage.generatedAt)}`
              : "实时按需汇总"}
          </span>
        </span>
        <button
          type="button"
          data-testid="quota-popover-settings-button"
          onClick={() => {
            closeAll();
            onOpenQuotaSettings();
          }}
          className="gs-nav-item inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium shrink-0"
        >
          <StudioIcon name="sliders" size="xs" />
          <span>额度配置</span>
          <StudioIcon name="chevron-right" size="xs" tone="muted" />
        </button>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`${testIdPrefix}-trigger`}
        aria-haspopup="dialog"
        aria-expanded={effectiveOpen}
        aria-controls={effectiveOpen ? POPOVER_ID : undefined}
        aria-label={triggerLabel}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={() => {
          clearCloseTimer();
          if (open) {
            setHoverOpen(false);
            onOpenChange(false);
          } else {
            onOpenChange(true);
          }
        }}
        data-open={effectiveOpen ? "true" : "false"}
        className={`gs-quota-trigger inline-flex h-8 w-8 shrink-0 items-center justify-center ${
          variant === "compact" ? "rounded-full" : "rounded-lg"
        }`}
      >
        <QuotaCooldownDial
          level={overallLevel}
          remainingRatio={remainingRatio}
          loading={loading && !usage}
          testId={`${testIdPrefix}-dial`}
        />
      </button>

      {popoverNode &&
        typeof document !== "undefined" &&
        createPortal(popoverNode, document.body)}
    </>
  );
}