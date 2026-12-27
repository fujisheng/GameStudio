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
import {
  type SubscriptionQuotaItem,
  type SubscriptionUsageSummary,
  type UsageRangeLevel,
} from "@gamestudio/protocol";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { Button } from "./ui/Button";
import { IconActionButton } from "./ui/IconActionButton";
import { Sheet, useIsCompactViewport } from "./ui/Sheet";
import { StatusDot } from "./ui/StatusDot";
import "../styles/v3/settings-global-v2.css";
import type { WsConnectionStatus } from "../lib/ws";
import {
  formatCompactNumber,
  formatItemRemainingShort,
  formatQuotaValue,
  formatResetCountdown,
  formatResetCycleLabel,
  formatSidebarFooterQuotaLabel,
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
  variant?: "sidebar" | "compact" | "statusbar" | "sidebar-footer";
  fullWidth?: boolean;
  wsStatus?: WsConnectionStatus;
  testIdPrefix?: string;
}

const POPOVER_ID = "subscription-quota-popover";
const DESKTOP_POPOVER_WIDTH = 340;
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
  size = 18,
  testId,
}: {
  level: UsageRangeLevel;
  remainingRatio: number | null;
  loading?: boolean;
  size?: number;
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
      width={size}
      height={size}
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
  return Math.max(3, clamped);
}

function SubscriptionItemRow({ item }: { item: SubscriptionQuotaItem }) {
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
  const roleHint = item.roles.includes("coordinator")
    ? "总控"
    : item.roles.includes("worker")
      ? "Worker"
      : null;

  return (
    <div
      data-testid={`quota-item-${item.id}`}
      data-level={itemTier}
      className="gs-quota-card px-3.5 py-2.5 space-y-1.5"
    >
      {/* Primary line: provider + name | remaining value */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <StudioIcon
            name={iconName}
            size="xs"
            tone="muted"
            className="shrink-0"
          />
          <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
            {item.displayName}
          </span>
          {roleHint && (
            <>
              <span aria-hidden="true" className="shrink-0 text-[11px] gs-text-subtle">·</span>
              <span className="shrink-0 text-[11px] gs-text-muted">{roleHint}</span>
            </>
          )}
        </div>
        <span
          data-testid={`quota-item-remaining-${item.id}`}
          className="shrink-0 text-[12px] font-semibold tabular-nums text-[var(--gs-text-strong)]"
        >
          {isMeasurable ? `剩余 ${remainingShort}` : "未知"}
        </span>
      </div>

      {/* Subtle plan / model line */}
      {(item.planLabel || item.activeModel) && (
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] gs-text-muted">
          {item.planLabel && <span className="truncate">{item.planLabel}</span>}
          {item.planLabel && item.activeModel && <span aria-hidden="true">·</span>}
          {item.activeModel && (
            <span className="truncate font-mono text-[11px]">
              {item.activeModel}
            </span>
          )}
        </div>
      )}

      {/* Flat progress bar(s) — zero nested boxes */}
      {hasMultiWindows ? (
        <div className="space-y-1.5 pt-0.5">
          {windows.map((win) => {
            const winTier = getRemainingProgressTier(
              win.remainingPercent,
              win.level,
            );
            const winBarPct = resolveRemainingBarWidth(win.remainingPercent);
            const countdown = formatResetCountdown(win.resetAt);
            return (
              <div
                key={win.id}
                data-testid={`quota-window-${item.id}-${win.id}`}
                data-level={winTier}
                className="space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums gs-text-muted">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[var(--gs-text-secondary)]">
                      {win.label}
                    </span>
                    {countdown && (
                      <span className="shrink-0 text-[11px] gs-text-muted">
                        {countdown}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[var(--gs-text-secondary)]">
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
                    style={{ width: `${winBarPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : isMeasurable ? (
        <div className="space-y-1 pt-0.5">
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
            <div className="text-[11px] gs-text-muted tabular-nums">
              周期上限 {formatQuotaValue(item.quota.limit, item.quota.unit)}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1 pt-0.5">
          <div
            data-testid={`quota-bar-unknown-${item.id}`}
            className="gs-quota-bar gs-quota-bar-unknown"
            aria-hidden="true"
          />
          <div className="text-[11px] gs-text-muted">
            额度未知 / 不可用{item.quota.note ? ` · ${item.quota.note}` : ""}
          </div>
        </div>
      )}

      {/* Flat inline telemetry & reset time */}
      <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted tabular-nums">
        <span className="inline-flex min-w-0 items-center gap-1">
          <span className="truncate">
            今日 {item.localUsage.todayRuns} 次
            {item.localUsage.todayTokens > 0
              ? ` · ${formatCompactNumber(item.localUsage.todayTokens)} tok`
              : ""}
            {item.localUsage.todayCostUsd > 0
              ? ` · $${item.localUsage.todayCostUsd.toFixed(2)}`
              : ""}
          </span>
          {item.localUsage.activeRuns > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[var(--gs-text-secondary)]">
              <StatusDot tone="success" size={6} pulse />
              {item.localUsage.activeRuns}
            </span>
          )}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          <span>{sourceLabel}</span>
          <span>·</span>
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
  fullWidth = false,
  wsStatus,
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
  const isCompact = useIsCompactViewport();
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
    usage?.overall.level !== "unknown" &&
    (usage?.overall.measurableCount ?? 0) > 0 &&
    usage?.overall.ratio !== null &&
    usage?.overall.ratio !== undefined &&
    Number.isFinite(usage.overall.ratio)
      ? Math.max(0, Math.min(1, 1 - usage.overall.ratio))
      : null;
  const remainingPctLabel =
    remainingRatio !== null ? `${Math.round(remainingRatio * 100)}%` : null;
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

    if (variant === "sidebar-footer") {
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rect.left, vw - width - VIEWPORT_MARGIN),
      );
      const bottom = Math.max(VIEWPORT_MARGIN, vh - rect.top + 8);
      setPopoverStyle({
        position: "fixed",
        left,
        bottom,
        width,
        transformOrigin: "bottom left",
      });
      return;
    }

    if (variant === "statusbar") {
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rect.right - width, vw - width - VIEWPORT_MARGIN),
      );
      const bottom = Math.max(VIEWPORT_MARGIN, vh - rect.top + 6);
      setPopoverStyle({
        position: "fixed",
        left,
        bottom,
        width,
        transformOrigin: "bottom right",
      });
      return;
    }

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

  const quotaPanelBody = (
      <div>
        {loading && !usage ? (
          <div
            data-testid="quota-popover-loading"
            className="px-3.5 py-5 space-y-2 text-center"
          >
            <div className="mx-auto h-2 w-24 rounded-full bg-[var(--gs-surface-hover)] animate-pulse" />
            <div className="text-[11px] gs-text-muted">
              正在汇总订阅额度与本机用量…
            </div>
          </div>
        ) : error && !usage ? (
          <div
            data-testid="quota-popover-error"
            className="px-3.5 py-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2 text-[11px] leading-snug text-[var(--gs-text-secondary)]">
              <StudioIcon name="alert-circle" size="xs" tone="muted" className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
            <Button
              variant="ghost"
              size="md"
              fullWidth
              leadingIcon="refresh"
              onClick={() => void handleManualRefresh()}
            >
              重试拉取
            </Button>
          </div>
        ) : !usage || (usage.items.length === 0 && (usage.quotaCooldowns?.length ?? 0) === 0) ? (
          <div
            data-testid="quota-popover-empty"
            className="px-3.5 py-6 text-center space-y-2"
          >
            <StudioIcon name="activity" size="md" className="mx-auto text-[var(--muted-foreground,var(--gs-text-muted))] opacity-70" />
            <div className="text-[12px] font-medium text-[var(--gs-text)]">
              暂未检测到已启用的订阅
            </div>
            <p className="text-[11px] gs-text-muted leading-relaxed">
              请在设置中心检查订阅 CLI 或登记周期预算上限。
            </p>
            <Button
              variant="primary"
              size="md"
              leadingIcon="sliders"
              aria-label="前往额度与订阅"
              title="前往额度与订阅"
              onClick={() => {
                closeAll();
                onOpenQuotaSettings();
              }}
            >
              前往配置
            </Button>
          </div>
        ) : (
          <div>
            {error && (
              <div className="border-b border-[var(--gs-hairline)] px-3.5 py-1.5 text-[11px] gs-text-muted">
                刷新失败：{error}（展示上次快照）
              </div>
            )}

            {/* Flat 1-line Summary Strip */}
            {orderedPopoverItems.length > 1 && (
              <div
                data-testid="quota-popover-summary-strip"
                className="flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-3.5 py-1.5 text-[11px] gs-text-muted tabular-nums"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span>今日调用</span>
                  <span className="font-medium text-[var(--gs-text-secondary)]">
                    {usage.overall.totalTodayRuns} 次
                  </span>
                  {usage.overall.totalActiveRuns > 0 && (
                    <StatusDot
                      tone="success"
                      size={6}
                      pulse
                      label={`${usage.overall.totalActiveRuns} 个任务运行中`}
                    />
                  )}
                </span>
                {(usage.overall.totalTodayCostUsd > 0 ||
                  usage.overall.totalTodayTokens > 0) && (
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <span>今日消耗</span>
                    <span className="font-medium text-[var(--gs-text-secondary)]">
                      {usage.overall.totalTodayCostUsd > 0
                        ? `$${usage.overall.totalTodayCostUsd.toFixed(2)}`
                        : `${formatCompactNumber(usage.overall.totalTodayTokens)} tok`}
                    </span>
                  </span>
                )}
              </div>
            )}

            {/* Flat Divided Rows */}
            {orderedPopoverItems.length > 0 && (
              <div
                ref={quotaCardsScrollRef}
                className="max-h-[min(360px,54dvh)] divide-y divide-[var(--gs-hairline)] overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather"
              >
                {orderedPopoverItems.map((item) => (
                  <SubscriptionItemRow key={item.id} item={item} />
                ))}
              </div>
            )}

            {/* Flat Cooldown Pools Section */}
            {(usage.quotaCooldowns?.length ?? 0) > 0 && (
              <div
                data-testid="quota-cooldowns-section"
                className="border-t border-[var(--gs-hairline)] px-3.5 py-2 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  <span>限额冷却池</span>
                  <span className="gs-text-muted tabular-nums">
                    {usage.quotaCooldowns!.length}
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
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-[var(--gs-text)]">
                            {cd.quotaPoolKey}
                          </div>
                          <div className="truncate text-[11px] gs-text-muted">
                            约 {remainMin} 分钟后解除
                            {cd.resetHint ? ` · ${cd.resetHint}` : ""}
                          </div>
                        </div>
                        {onClearCooldown && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={clearingPoolKey === cd.quotaPoolKey}
                            testId={`quota-cooldown-reset-${cd.quotaPoolKey}`}
                            onClick={async () => {
                              setClearingPoolKey(cd.quotaPoolKey);
                              try {
                                await onClearCooldown(cd.quotaPoolKey);
                              } finally {
                                setClearingPoolKey(null);
                              }
                            }}
                          >
                            {clearingPoolKey === cd.quotaPoolKey
                              ? "重置中…"
                              : "重置冷却"}
                          </Button>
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
  );

  const quotaPanelFooter = (
      <div className="gs-quota-popover-footer px-3.5 py-2 flex items-center justify-between gap-2 min-w-0 text-[11px] gs-text-muted">
        <span className="truncate tabular-nums">
          {usage
            ? `更新于 ${formatUpdatedClock(usage.generatedAt)}`
            : "按需汇总"}
        </span>
        <Button
          variant="ghost"
          size="sm"
          trailingIcon="chevron-right"
          testId="quota-popover-settings-button"
          onClick={() => {
            closeAll();
            onOpenQuotaSettings();
          }}
        >
          额度与订阅
        </Button>
      </div>
  );

  const popoverNode = !isCompact && presence.mounted ? (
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
      className="gs-quota-popover gs-squircle z-50 overflow-hidden rounded-[12px] text-xs"
    >
      {/* Flat Header */}
      <div className="gs-quota-popover-header flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <QuotaCooldownDial
            level={overallLevel}
            remainingRatio={remainingRatio}
            loading={loading && !usage}
            size={15}
          />
          <span className="truncate text-[13px] font-semibold text-[var(--gs-text-strong)]">
            订阅额度
          </span>
          {usage && (
            <span className="shrink-0 text-[11px] gs-text-muted">
              {usage.overall.label}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconActionButton
            icon="refresh"
            size="sm"
            label="刷新订阅额度"
            tooltip="刷新订阅额度与本地用量"
            loading={refreshing || loading}
            disabled={refreshing || loading}
            testId="quota-popover-refresh-button"
            onClick={() => void handleManualRefresh()}
          />
          <IconActionButton
            icon="close"
            size="sm"
            label="关闭额度概览"
            testId="quota-popover-close-button"
            onClick={() => {
              closeAll();
              triggerRef.current?.focus();
            }}
          />
        </div>
      </div>

      {/* Flat Body */}
      {quotaPanelBody}

      {/* Flat Footer */}
      {quotaPanelFooter}
    </div>
  ) : null;

  const isStatusBar = variant === "statusbar";
  const isSidebarFooter = variant === "sidebar-footer";
  const footerPulseColor =
    wsStatus === "disconnected"
      ? "var(--destructive, var(--gs-danger))"
      : wsStatus === "connecting"
        ? "var(--warning, var(--gs-warning))"
        : "var(--success, var(--gs-success))";
  const footerQuota = formatSidebarFooterQuotaLabel(usage, loading);
  const footerSummaryText = footerQuota.label;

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
        title={triggerLabel}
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
        data-quota-state={isSidebarFooter ? footerQuota.state : undefined}
        className={
          isSidebarFooter
            ? `gs-v2-footer-quota tabular-nums${fullWidth ? " w-full justify-between" : ""}`
            : isStatusBar
              ? "gs-quota-trigger gs-status-bar-item text-[11px] tabular-nums"
              : `gs-quota-trigger inline-flex h-8 w-8 shrink-0 items-center justify-center ${
                  variant === "compact" ? "rounded-full" : "rounded-lg"
                }`
        }
      >
        {isSidebarFooter ? (
          fullWidth ? (
            <>
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`h-[6px] w-[6px] shrink-0 rounded-full ${
                    usage && usage.overall.totalActiveRuns > 0 ? "animate-pulse" : ""
                  }`}
                  style={{ backgroundColor: footerPulseColor }}
                />
                <span className="truncate leading-none">{footerSummaryText}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                <span>
                  {footerQuota.state === "loading"
                    ? "读取中…"
                    : footerQuota.state === "unconfigured"
                      ? "查看"
                      : "详情"}
                </span>
                <StudioIcon name="chevron-right" size="xs" tone="muted" />
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className={`h-[6px] w-[6px] shrink-0 rounded-full ${
                  usage && usage.overall.totalActiveRuns > 0 ? "animate-pulse" : ""
                }`}
                style={{ backgroundColor: footerPulseColor }}
              />
              <span className="truncate leading-none">{footerSummaryText}</span>
            </>
          )
        ) : (
          <>
            <QuotaCooldownDial
              level={overallLevel}
              remainingRatio={remainingRatio}
              loading={loading && !usage}
              size={isStatusBar ? 14 : 18}
              testId={`${testIdPrefix}-dial`}
            />
            {isStatusBar && (
              <span className="leading-none">
                {remainingPctLabel ? `剩 ${remainingPctLabel}` : "额度"}
              </span>
            )}
          </>
        )}
      </button>

      {popoverNode &&
        typeof document !== "undefined" &&
        createPortal(popoverNode, document.body)}

      {isCompact ? (
        <Sheet
          open={effectiveOpen}
          onClose={closeAll}
          variant="bottom"
          title={usage ? `订阅额度 · ${usage.overall.label}` : "订阅额度"}
          testId={`${testIdPrefix}-popover`}
          bodyClassName="px-0 pb-0"
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="lg"
                leadingIcon="refresh"
                loading={refreshing || loading}
                testId="quota-popover-refresh-button"
                onClick={() => void handleManualRefresh()}
              >
                刷新
              </Button>
              <Button
                variant="primary"
                size="lg"
                trailingIcon="chevron-right"
                testId="quota-popover-settings-button"
                onClick={() => {
                  closeAll();
                  onOpenQuotaSettings();
                }}
              >
                额度配置
              </Button>
            </div>
          }
        >
          {quotaPanelBody}
        </Sheet>
      ) : null}
    </>
  );
}
