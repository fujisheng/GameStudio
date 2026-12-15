import { z } from "zod";
import { QuotaPoolCooldownSchema } from "./scheduling-routing.js";

export const UsageRangeLevelSchema = z.enum([
  "plenty",
  "elevated",
  "critical",
  "unknown",
]);
export type UsageRangeLevel = z.infer<typeof UsageRangeLevelSchema>;

export const QuotaUnitSchema = z.enum([
  "usd",
  "tokens",
  "requests",
  "credits",
  "percent",
]);
export type QuotaUnit = z.infer<typeof QuotaUnitSchema>;

export const QuotaResetCycleSchema = z.enum([
  "hourly",
  "rolling_5h",
  "daily",
  "weekly",
  "monthly",
  "billing_cycle",
  "unknown",
]);
export type QuotaResetCycle = z.infer<typeof QuotaResetCycleSchema>;

export const QuotaDataSourceSchema = z.enum([
  "provider_api",
  "cli_probe",
  "local_budget",
  "local_estimate",
  "unavailable",
]);
export type QuotaDataSource = z.infer<typeof QuotaDataSourceSchema>;

export const QuotaAvailabilitySchema = z.enum([
  "available",
  "partial",
  "unavailable",
]);
export type QuotaAvailability = z.infer<typeof QuotaAvailabilitySchema>;

export const SubscriptionQuotaWindowSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  group: z.string().nullable().optional(),
  resetCycle: QuotaResetCycleSchema,
  usedPercent: z.number().min(0).max(100),
  remainingPercent: z.number().min(0).max(100),
  level: UsageRangeLevelSchema,
  levelLabel: z.string().min(1),
  resetAt: z.number().int().nullable(),
});
export type SubscriptionQuotaWindow = z.infer<
  typeof SubscriptionQuotaWindowSchema
>;

export const SubscriptionQuotaMetricsSchema = z.object({
  availability: QuotaAvailabilitySchema,
  source: QuotaDataSourceSchema,
  unit: QuotaUnitSchema.nullable(),
  used: z.number().min(0).nullable(),
  limit: z.number().min(0).nullable(),
  remaining: z.number().min(0).nullable(),
  ratio: z.number().min(0).nullable(),
  percent: z.number().int().min(0).nullable(),
  level: UsageRangeLevelSchema,
  levelLabel: z.string().min(1),
  resetCycle: QuotaResetCycleSchema,
  resetAt: z.number().int().nullable(),
  note: z.string().nullable(),
  windows: z.array(SubscriptionQuotaWindowSchema).optional(),
});
export type SubscriptionQuotaMetrics = z.infer<
  typeof SubscriptionQuotaMetricsSchema
>;

export const LocalProviderUsageSchema = z.object({
  todayRuns: z.number().int().min(0),
  cycleRuns: z.number().int().min(0),
  activeRuns: z.number().int().min(0),
  todayTokens: z.number().int().min(0),
  cycleTokens: z.number().int().min(0),
  todayCostUsd: z.number().min(0),
  cycleCostUsd: z.number().min(0),
  lastUsedAt: z.number().int().nullable(),
});
export type LocalProviderUsage = z.infer<typeof LocalProviderUsageSchema>;

export const SubscriptionQuotaItemSchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  displayName: z.string().min(1),
  planLabel: z.string().nullable(),
  kind: z.enum(["provider", "studio_budget"]),
  enabled: z.boolean(),
  available: z.boolean(),
  roles: z.array(z.enum(["coordinator", "worker"])),
  activeModel: z.string().nullable(),
  modelsCount: z.number().int().min(0),
  version: z.string().nullable(),
  quota: SubscriptionQuotaMetricsSchema,
  localUsage: LocalProviderUsageSchema,
  error: z.string().nullable(),
});
export type SubscriptionQuotaItem = z.infer<typeof SubscriptionQuotaItemSchema>;

export const OverallUsageSummarySchema = z.object({
  level: UsageRangeLevelSchema,
  label: z.string().min(1),
  ratio: z.number().min(0).nullable(),
  percent: z.number().int().min(0).nullable(),
  enabledCount: z.number().int().min(0),
  measurableCount: z.number().int().min(0),
  unavailableCount: z.number().int().min(0),
  bottleneckId: z.string().nullable(),
  bottleneckName: z.string().nullable(),
  totalTodayRuns: z.number().int().min(0),
  totalActiveRuns: z.number().int().min(0),
  totalTodayTokens: z.number().int().min(0),
  totalTodayCostUsd: z.number().min(0),
});
export type OverallUsageSummary = z.infer<typeof OverallUsageSummarySchema>;

export const SubscriptionUsageSummarySchema = z.object({
  generatedAt: z.number().int(),
  overall: OverallUsageSummarySchema,
  items: z.array(SubscriptionQuotaItemSchema),
  dailyBudgetUsd: z.number().min(0),
  quotaCooldowns: z.array(QuotaPoolCooldownSchema).optional(),
});
export type SubscriptionUsageSummary = z.infer<
  typeof SubscriptionUsageSummarySchema
>;

export const GetSubscriptionUsageQuerySchema = z.object({
  refresh: z.enum(["0", "1", "true", "false"]).optional(),
});
export type GetSubscriptionUsageQuery = z.infer<
  typeof GetSubscriptionUsageQuerySchema
>;

export const UpdateSubscriptionQuotaConfigSchema = z.object({
  planLabel: z.string().trim().max(80).nullable().optional(),
  quotaUnit: QuotaUnitSchema.nullable().optional(),
  quotaLimit: z.number().min(0).max(1_000_000_000).nullable().optional(),
  resetCycle: QuotaResetCycleSchema.optional(),
  note: z.string().trim().max(240).nullable().optional(),
});
export type UpdateSubscriptionQuotaConfigInput = z.infer<
  typeof UpdateSubscriptionQuotaConfigSchema
>;

export const ProviderQuotaSnapshotEntrySchema = z.object({
  planLabel: z.string().trim().max(80).nullable().optional(),
  unit: QuotaUnitSchema,
  used: z.number().min(0),
  limit: z.number().positive(),
  resetCycle: QuotaResetCycleSchema.optional(),
  resetAt: z.number().int().nullable().optional(),
  source: z.enum(["provider_api", "cli_probe"]).optional(),
  note: z.string().trim().max(240).nullable().optional(),
  windows: z.array(SubscriptionQuotaWindowSchema).optional(),
});
export type ProviderQuotaSnapshotEntry = z.infer<
  typeof ProviderQuotaSnapshotEntrySchema
>;

export const ProviderQuotaSnapshotFileSchema = z.object({
  updatedAt: z.number().int().optional(),
  providers: z.record(z.string().min(1), ProviderQuotaSnapshotEntrySchema),
});
export type ProviderQuotaSnapshotFile = z.infer<
  typeof ProviderQuotaSnapshotFileSchema
>;

export interface ClassifiedUsageRange {
  ratio: number | null;
  percent: number | null;
  remaining: number | null;
  level: UsageRangeLevel;
  levelLabel: string;
}

/**
 * Classifies used/limit into discrete usage range tiers:
 * - plenty: < 60% ("充裕")
 * - elevated: 60%..84% ("偏高")
 * - critical: 85%..99% ("接近上限") / >= 100% ("已达上限")
 * - unknown: invalid or missing ceiling ("未知")
 */
export function classifyUsageRange(
  used: number | null,
  limit: number | null,
): ClassifiedUsageRange {
  if (
    used === null ||
    limit === null ||
    !Number.isFinite(used) ||
    !Number.isFinite(limit) ||
    used < 0 ||
    limit <= 0
  ) {
    return {
      ratio: null,
      percent: null,
      remaining: null,
      level: "unknown",
      levelLabel: "未知",
    };
  }

  const ratio = Number((used / limit).toFixed(4));
  const percent = Math.round((used / limit) * 100);
  const remaining = Number(Math.max(0, limit - used).toFixed(6));

  if (ratio >= 1) {
    return {
      ratio,
      percent,
      remaining,
      level: "critical",
      levelLabel: "已达上限",
    };
  }
  if (ratio >= 0.85) {
    return {
      ratio,
      percent,
      remaining,
      level: "critical",
      levelLabel: "接近上限",
    };
  }
  if (ratio >= 0.6) {
    return {
      ratio,
      percent,
      remaining,
      level: "elevated",
      levelLabel: "偏高",
    };
  }
  return {
    ratio,
    percent,
    remaining,
    level: "plenty",
    levelLabel: "充裕",
  };
}

/** Maps a classified ratio/level to 0..4 lit capsules for the compact range meter. */
export function getUsageRangeSegments(
  ratio: number | null,
  level: UsageRangeLevel,
): 0 | 1 | 2 | 3 | 4 {
  if (level === "unknown" || ratio === null || !Number.isFinite(ratio) || ratio < 0) {
    return 0;
  }
  if (level === "critical" || ratio >= 0.85) {
    return 4;
  }
  if (level === "elevated" || ratio >= 0.6) {
    return 3;
  }
  if (ratio >= 0.3) {
    return 2;
  }
  return 1;
}

/**
 * Aggregates overall studio usage pressure across enabled items using worst-case
 * (peak bottleneck) ratio so a nearly-exhausted subscription is never hidden by averaging.
 */
export function aggregateOverallUsage(
  items: ReadonlyArray<SubscriptionQuotaItem>,
): OverallUsageSummary {
  const enabledItems = items.filter((item) => item.enabled);
  const providerItems = enabledItems.filter((item) => item.kind === "provider");
  const statsSource = providerItems.length > 0 ? providerItems : enabledItems;

  let totalTodayRuns = 0;
  let totalActiveRuns = 0;
  let totalTodayTokens = 0;
  let totalTodayCostUsd = 0;

  for (const item of statsSource) {
    totalTodayRuns += Math.max(0, item.localUsage.todayRuns);
    totalActiveRuns += Math.max(0, item.localUsage.activeRuns);
    totalTodayTokens += Math.max(0, item.localUsage.todayTokens);
    totalTodayCostUsd += Math.max(0, item.localUsage.todayCostUsd);
  }

  let measurableCount = 0;
  let bottleneck: SubscriptionQuotaItem | null = null;

  for (const item of enabledItems) {
    if (
      item.quota.ratio !== null &&
      Number.isFinite(item.quota.ratio) &&
      item.quota.level !== "unknown"
    ) {
      measurableCount += 1;
      if (
        !bottleneck ||
        (bottleneck.quota.ratio ?? -1) < item.quota.ratio
      ) {
        bottleneck = item;
      }
    }
  }

  const unavailableCount = Math.max(0, enabledItems.length - measurableCount);

  if (!bottleneck || bottleneck.quota.ratio === null) {
    return {
      level: "unknown",
      label: "未知",
      ratio: null,
      percent: null,
      enabledCount: enabledItems.length,
      measurableCount: 0,
      unavailableCount,
      bottleneckId: null,
      bottleneckName: null,
      totalTodayRuns,
      totalActiveRuns,
      totalTodayTokens,
      totalTodayCostUsd: Number(totalTodayCostUsd.toFixed(6)),
    };
  }

  const classified = classifyUsageRange(bottleneck.quota.ratio, 1);
  return {
    level: classified.level,
    label: classified.levelLabel,
    ratio: bottleneck.quota.ratio,
    percent: bottleneck.quota.percent ?? classified.percent,
    enabledCount: enabledItems.length,
    measurableCount,
    unavailableCount,
    bottleneckId: bottleneck.id,
    bottleneckName: bottleneck.displayName,
    totalTodayRuns,
    totalActiveRuns,
    totalTodayTokens,
    totalTodayCostUsd: Number(totalTodayCostUsd.toFixed(6)),
  };
}

/** Computes the inclusive start timestamp (ms) of the active quota reset window. */
export function computeResetWindowStart(
  cycle: QuotaResetCycle,
  nowMs: number = Date.now(),
): number {
  const d = new Date(nowMs);
  switch (cycle) {
    case "hourly": {
      d.setMinutes(0, 0, 0);
      return d.getTime();
    }
    case "rolling_5h": {
      return nowMs - 5 * 3600 * 1000;
    }
    case "daily": {
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case "weekly": {
      const day = d.getDay();
      const diffToMonday = day === 0 ? 6 : day - 1;
      d.setDate(d.getDate() - diffToMonday);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case "monthly": {
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case "billing_cycle":
    case "unknown": {
      return nowMs - 30 * 24 * 3600 * 1000;
    }
  }
}

/** Computes the next reset timestamp (ms), or null if the reset schedule is unknown. */
export function computeNextResetAt(
  cycle: QuotaResetCycle,
  nowMs: number = Date.now(),
): number | null {
  const d = new Date(nowMs);
  switch (cycle) {
    case "hourly": {
      d.setMinutes(0, 0, 0);
      d.setHours(d.getHours() + 1);
      return d.getTime();
    }
    case "rolling_5h": {
      return nowMs + 5 * 3600 * 1000;
    }
    case "daily": {
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    case "weekly": {
      const day = d.getDay();
      const diffToMonday = day === 0 ? 6 : day - 1;
      d.setDate(d.getDate() - diffToMonday + 7);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case "monthly": {
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      d.setMonth(d.getMonth() + 1);
      return d.getTime();
    }
    case "billing_cycle":
    case "unknown": {
      return null;
    }
  }
}
