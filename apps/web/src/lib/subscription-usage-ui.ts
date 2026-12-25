import type {
  QuotaResetCycle,
  QuotaUnit,
  SubscriptionQuotaItem,
  SubscriptionQuotaMetrics,
  SubscriptionUsageSummary,
  UsageRangeLevel,
} from "@gamestudio/protocol";
import type { StudioIconName } from "../components/icons";
import type { StatusTone } from "./theme-tokens";

export function getUsageLevelTone(level: UsageRangeLevel): StatusTone {
  switch (level) {
    case "plenty":
      return "success";
    case "elevated":
      return "warning";
    case "critical":
      return "danger";
    case "unknown":
    default:
      return "neutral";
  }
}

/**
 * Resolves a bespoke 256x256 subscription brand icon for a quota item.
 * Falls back cleanly to the neutral "cpu" glyph for custom/third-party providers.
 */
export function resolveSubscriptionIconName(
  item: Pick<SubscriptionQuotaItem, "id" | "providerId" | "kind">,
): StudioIconName {
  if (item.kind === "studio_budget" || item.providerId === "studio") {
    return "provider-budget";
  }
  const key = `${item.providerId} ${item.id}`.toLowerCase();
  if (key.includes("opencode")) return "provider-opencode";
  if (key.includes("antigravity") || key.includes("agy")) {
    return "provider-antigravity";
  }
  if (key.includes("claude") || key.includes("anthropic")) {
    return "provider-claude";
  }
  if (key.includes("codex") || key.includes("openai")) {
    return "provider-codex";
  }
  return "cpu";
}

/**
 * Computes the remaining percentage (0..100) for a measurable quota item,
 * or null when quota capacity is unavailable/unknown.
 */
export function getRemainingPercent(
  quota: Pick<
    SubscriptionQuotaMetrics,
    "availability" | "ratio" | "percent" | "remaining" | "limit" | "unit" | "level"
  >,
): number | null {
  if (
    quota.availability !== "available" ||
    quota.level === "unknown" ||
    quota.ratio === null ||
    !Number.isFinite(quota.ratio)
  ) {
    return null;
  }
  if (
    quota.unit === "percent" &&
    quota.remaining !== null &&
    Number.isFinite(quota.remaining)
  ) {
    return Math.max(0, Math.min(100, Math.round(quota.remaining)));
  }
  if (quota.percent !== null && Number.isFinite(quota.percent)) {
    return Math.max(0, Math.min(100, Math.round(100 - quota.percent)));
  }
  return Math.max(0, Math.min(100, Math.round((1 - quota.ratio) * 100)));
}

/**
 * Maps remaining percentage to semantic progress color tiers aligned with protocol levels:
 * - > 40% remaining  -> "plenty"   (green / --gs-success)
 * - 16..40% remaining -> "elevated" (amber / --gs-warning)
 * - <= 15% remaining -> "critical" (red / --gs-danger)
 * - null / unknown   -> "unknown"  (muted neutral)
 */
export function getRemainingProgressTier(
  remainingPercent: number | null,
  explicitLevel?: UsageRangeLevel,
): UsageRangeLevel {
  if (
    explicitLevel === "unknown" ||
    remainingPercent === null ||
    !Number.isFinite(remainingPercent)
  ) {
    return "unknown";
  }
  if (remainingPercent <= 15) return "critical";
  if (remainingPercent <= 40) return "elevated";
  return "plenty";
}

function formatCompactUsdRemaining(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0";
  if (value < 0.01) return "<$0.01";
  if (value >= 100) return `$${Math.round(value)}`;
  if (Math.abs(value - Math.round(value)) < 0.005) {
    return `$${Math.round(value)}`;
  }
  return `$${value.toFixed(2)}`;
}

/**
 * Formats a compact, high-legibility remaining value to sit directly after
 * each subscription's brand icon in collapsed triggers and card headers.
 */
export function formatItemRemainingShort(item: SubscriptionQuotaItem): string {
  const { quota } = item;
  const remainingPct = getRemainingPercent(quota);
  if (remainingPct === null) {
    return "--";
  }

  const hasWindows = Array.isArray(quota.windows) && quota.windows.length > 0;
  if (hasWindows || quota.unit === "percent") {
    return `${remainingPct}%`;
  }

  if (quota.remaining !== null && Number.isFinite(quota.remaining)) {
    switch (quota.unit) {
      case "usd":
        return formatCompactUsdRemaining(quota.remaining);
      case "tokens":
        return formatCompactNumber(quota.remaining);
      case "requests":
        return `${Math.round(quota.remaining)}次`;
      case "credits":
        return `${Number(quota.remaining.toFixed(1))}分`;
      default:
        return `${remainingPct}%`;
    }
  }

  return `${remainingPct}%`;
}

function levelUrgencyRank(level: UsageRangeLevel): number {
  switch (level) {
    case "critical":
      return 0;
    case "elevated":
      return 1;
    case "plenty":
      return 2;
    case "unknown":
    default:
      return 3;
  }
}

/**
 * Selects enabled subscription items for collapsed trigger chips, surfacing the
 * tightest / most urgent measurable subscriptions first so critical limits are never hidden.
 */
export function selectTriggerSubscriptionItems(
  items: ReadonlyArray<SubscriptionQuotaItem>,
  maxVisible: number,
): { visible: SubscriptionQuotaItem[]; overflowCount: number } {
  const enabled = items.filter((item) => item.enabled);
  const sorted = [...enabled].sort((a, b) => {
    const aRem = getRemainingPercent(a.quota);
    const bRem = getRemainingPercent(b.quota);
    const aTier = getRemainingProgressTier(aRem, a.quota.level);
    const bTier = getRemainingProgressTier(bRem, b.quota.level);
    const rankDiff = levelUrgencyRank(aTier) - levelUrgencyRank(bTier);
    if (rankDiff !== 0) return rankDiff;

    if (aRem !== null && bRem !== null && aRem !== bRem) {
      return aRem - bRem;
    }

    const aKindRank = a.kind === "provider" ? 0 : 1;
    const bKindRank = b.kind === "provider" ? 0 : 1;
    if (aKindRank !== bKindRank) return aKindRank - bKindRank;

    return a.displayName.localeCompare(b.displayName);
  });

  const cap = Math.max(0, Math.floor(maxVisible));
  const visible = sorted.slice(0, cap);
  return {
    visible,
    overflowCount: Math.max(0, sorted.length - visible.length),
  };
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return String(Math.round(value));
}

export function formatQuotaValue(
  value: number | null,
  unit: QuotaUnit | null,
): string {
  if (value === null || !Number.isFinite(value)) {
    return "未知";
  }
  switch (unit) {
    case "usd":
      return value > 0 && value < 0.01
        ? `$${value.toFixed(4)}`
        : `$${value.toFixed(2)}`;
    case "tokens":
      return formatCompactNumber(value);
    case "requests":
      return `${Math.round(value)} 次`;
    case "credits":
      return `${Number(value.toFixed(1))} 积分`;
    case "percent":
      return `${Math.round(value)}%`;
    default:
      return formatCompactNumber(value);
  }
}

export function formatResetCycleBase(cycle: QuotaResetCycle): string {
  switch (cycle) {
    case "hourly":
      return "每小时重置";
    case "rolling_5h":
      return "滚动 5 小时";
    case "daily":
      return "每日重置";
    case "weekly":
      return "每周重置";
    case "monthly":
      return "每月重置";
    case "billing_cycle":
      return "按账单周期重置";
    case "unknown":
    default:
      return "重置周期未知";
  }
}

export function formatResetCountdown(
  resetAt: number | null,
  nowMs: number = Date.now(),
): string | null {
  if (resetAt === null || !Number.isFinite(resetAt)) {
    return null;
  }
  const diffMs = resetAt - nowMs;
  if (diffMs <= 0) {
    return "即将重置";
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}分钟后`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 48) {
    return `${totalHours}小时后`;
  }
  const totalDays = Math.ceil(totalHours / 24);
  return `${totalDays}天后`;
}

export function formatResetCycleLabel(
  cycle: QuotaResetCycle,
  resetAt: number | null,
  nowMs: number = Date.now(),
): string {
  const base = formatResetCycleBase(cycle);
  if (cycle === "unknown" && resetAt === null) {
    return base;
  }
  const countdown = formatResetCountdown(resetAt, nowMs);
  return countdown ? `${base} · ${countdown}` : base;
}

export function getIndicatorSummaryText(
  usage: SubscriptionUsageSummary | null,
  loading: boolean,
  error: string | null,
): string {
  if (!usage) {
    if (loading) return "检测中…";
    if (error) return "待刷新";
    return "未知";
  }
  const { overall } = usage;
  if (overall.level !== "unknown" && overall.percent !== null) {
    return overall.label;
  }
  if (overall.enabledCount > 0) {
    return `未知 · ${overall.enabledCount}项`;
  }
  return "未启用";
}

export type SidebarFooterQuotaState =
  | "loading"
  | "measured"
  | "spend_only"
  | "unconfigured"
  | "exhausted";

/**
 * 侧栏底脚额度显示文案（零额度或未配置时避免误导性 `0%`）。
 */
export function formatSidebarFooterQuotaLabel(
  usage: SubscriptionUsageSummary | null,
  loading: boolean,
): { label: string; state: SidebarFooterQuotaState; remainingPercent: number | null } {
  const hasMeasurable = Boolean(
    usage &&
      usage.overall.level !== "unknown" &&
      usage.overall.measurableCount > 0 &&
      usage.overall.ratio !== null &&
      Number.isFinite(usage.overall.ratio),
  );
  const remainingPct = hasMeasurable
    ? Math.max(0, Math.min(100, Math.round((1 - usage!.overall.ratio!) * 100)))
    : null;
  const hasSpend = Boolean(
    usage &&
      Number.isFinite(usage.overall.totalTodayCostUsd) &&
      usage.overall.totalTodayCostUsd > 0,
  );

  if (loading && !usage) {
    return { label: "额度", state: "loading", remainingPercent: null };
  }
  if (remainingPct !== null && remainingPct > 0) {
    return {
      label: `剩 ${remainingPct}%`,
      state: "measured",
      remainingPercent: remainingPct,
    };
  }
  if (remainingPct === 0) {
    if (hasSpend) {
      return {
        label: `$${usage!.overall.totalTodayCostUsd.toFixed(2)}`,
        state: "exhausted",
        remainingPercent: 0,
      };
    }
    return {
      label: "额度与订阅",
      state: "unconfigured",
      remainingPercent: 0,
    };
  }
  if (hasSpend) {
    return {
      label: `$${usage!.overall.totalTodayCostUsd.toFixed(2)}`,
      state: "spend_only",
      remainingPercent: null,
    };
  }
  if (usage) {
    return {
      label: "未配置额度",
      state: "unconfigured",
      remainingPercent: null,
    };
  }
  return {
    label: "额度与订阅",
    state: "unconfigured",
    remainingPercent: null,
  };
}

export function getQuotaSourceLabel(source: string): string {
  switch (source) {
    case "provider_api":
      return "远端实时";
    case "cli_probe":
      return "CLI 探测";
    case "local_budget":
      return "配置上限";
    case "local_estimate":
      return "本机统计";
    default:
      return "不可用";
  }
}

export function formatUpdatedClock(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return "";
  try {
    return new Date(ts).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}
