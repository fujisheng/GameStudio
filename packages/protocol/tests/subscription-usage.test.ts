import { describe, expect, it } from "vitest";
import {
  aggregateOverallUsage,
  classifyUsageRange,
  computeNextResetAt,
  computeResetWindowStart,
  GetSubscriptionUsageQuerySchema,
  getUsageRangeSegments,
  ProviderQuotaSnapshotFileSchema,
  SubscriptionQuotaWindowSchema,
  SubscriptionUsageSummarySchema,
  UpdateSubscriptionQuotaConfigSchema,
  type SubscriptionQuotaItem,
} from "../src/index.js";

function makeItem(
  overrides: Partial<SubscriptionQuotaItem> & { id: string; displayName: string },
): SubscriptionQuotaItem {
  return {
    id: overrides.id,
    providerId: overrides.providerId ?? overrides.id,
    displayName: overrides.displayName,
    planLabel: overrides.planLabel ?? null,
    kind: overrides.kind ?? "provider",
    enabled: overrides.enabled ?? true,
    available: overrides.available ?? true,
    roles: overrides.roles ?? ["worker"],
    activeModel: overrides.activeModel ?? null,
    modelsCount: overrides.modelsCount ?? 0,
    version: overrides.version ?? null,
    quota: overrides.quota ?? {
      availability: "unavailable",
      source: "unavailable",
      unit: null,
      used: null,
      limit: null,
      remaining: null,
      ratio: null,
      percent: null,
      level: "unknown",
      levelLabel: "未知",
      resetCycle: "unknown",
      resetAt: null,
      note: "该订阅暂未提供远端额度接口",
    },
    localUsage: overrides.localUsage ?? {
      todayRuns: 0,
      cycleRuns: 0,
      activeRuns: 0,
      todayTokens: 0,
      cycleTokens: 0,
      todayCostUsd: 0,
      cycleCostUsd: 0,
      lastUsedAt: null,
    },
    error: overrides.error ?? null,
  };
}

describe("Subscription usage & quota protocol logic", () => {
  it("classifies usage ratios into plenty / elevated / critical / exhausted / unknown accurately", () => {
    expect(classifyUsageRange(0, 100)).toEqual({
      ratio: 0,
      percent: 0,
      remaining: 100,
      level: "plenty",
      levelLabel: "充裕",
    });

    expect(classifyUsageRange(59, 100)).toEqual({
      ratio: 0.59,
      percent: 59,
      remaining: 41,
      level: "plenty",
      levelLabel: "充裕",
    });

    expect(classifyUsageRange(60, 100)).toEqual({
      ratio: 0.6,
      percent: 60,
      remaining: 40,
      level: "elevated",
      levelLabel: "偏高",
    });

    expect(classifyUsageRange(84, 100)).toEqual({
      ratio: 0.84,
      percent: 84,
      remaining: 16,
      level: "elevated",
      levelLabel: "偏高",
    });

    expect(classifyUsageRange(85, 100)).toEqual({
      ratio: 0.85,
      percent: 85,
      remaining: 15,
      level: "critical",
      levelLabel: "接近上限",
    });

    expect(classifyUsageRange(100, 100)).toEqual({
      ratio: 1,
      percent: 100,
      remaining: 0,
      level: "critical",
      levelLabel: "已达上限",
    });

    expect(classifyUsageRange(125, 100)).toEqual({
      ratio: 1.25,
      percent: 125,
      remaining: 0,
      level: "critical",
      levelLabel: "已达上限",
    });

    for (const [used, limit] of [
      [null, 100],
      [10, null],
      [10, 0],
      [10, -5],
      [-1, 100],
      [Number.NaN, 100],
      [10, Number.POSITIVE_INFINITY],
    ] as const) {
      expect(classifyUsageRange(used, limit)).toEqual({
        ratio: null,
        percent: null,
        remaining: null,
        level: "unknown",
        levelLabel: "未知",
      });
    }
  });

  it("maps ratio & level to 0..4 stepped range meter segments", () => {
    expect(getUsageRangeSegments(null, "unknown")).toBe(0);
    expect(getUsageRangeSegments(0, "plenty")).toBe(1);
    expect(getUsageRangeSegments(0.25, "plenty")).toBe(1);
    expect(getUsageRangeSegments(0.3, "plenty")).toBe(2);
    expect(getUsageRangeSegments(0.59, "plenty")).toBe(2);
    expect(getUsageRangeSegments(0.6, "elevated")).toBe(3);
    expect(getUsageRangeSegments(0.84, "elevated")).toBe(3);
    expect(getUsageRangeSegments(0.85, "critical")).toBe(4);
    expect(getUsageRangeSegments(1.2, "critical")).toBe(4);
  });

  it("aggregates overall usage using worst-case enabled bottleneck without fabricating unavailable data", () => {
    // All unavailable -> unknown (never fabricates plenty / 0%)
    const unavailableOverall = aggregateOverallUsage([
      makeItem({
        id: "opencode2",
        displayName: "OpenCode ACP",
        localUsage: {
          todayRuns: 3,
          cycleRuns: 8,
          activeRuns: 1,
          todayTokens: 12000,
          cycleTokens: 42000,
          todayCostUsd: 0.15,
          cycleCostUsd: 0.45,
          lastUsedAt: 1_765_000_000_000,
        },
      }),
      makeItem({
        id: "antigravity",
        displayName: "Antigravity ACP",
        localUsage: {
          todayRuns: 2,
          cycleRuns: 5,
          activeRuns: 0,
          todayTokens: 8000,
          cycleTokens: 20000,
          todayCostUsd: 0.1,
          cycleCostUsd: 0.2,
          lastUsedAt: 1_765_000_000_000,
        },
      }),
    ]);

    expect(unavailableOverall.level).toBe("unknown");
    expect(unavailableOverall.label).toBe("未知");
    expect(unavailableOverall.ratio).toBeNull();
    expect(unavailableOverall.percent).toBeNull();
    expect(unavailableOverall.enabledCount).toBe(2);
    expect(unavailableOverall.measurableCount).toBe(0);
    expect(unavailableOverall.unavailableCount).toBe(2);
    expect(unavailableOverall.totalTodayRuns).toBe(5);
    expect(unavailableOverall.totalActiveRuns).toBe(1);
    expect(unavailableOverall.totalTodayTokens).toBe(20000);
    expect(unavailableOverall.totalTodayCostUsd).toBeCloseTo(0.25, 5);

    // Mixed measurable + disabled + studio budget -> worst-case enabled wins, disabled ignored, studio budget not double counted in local totals
    const mixedOverall = aggregateOverallUsage([
      makeItem({
        id: "opencode2",
        displayName: "OpenCode ACP",
        quota: {
          availability: "available",
          source: "provider_api",
          unit: "usd",
          used: 4,
          limit: 20,
          remaining: 16,
          ratio: 0.2,
          percent: 20,
          level: "plenty",
          levelLabel: "充裕",
          resetCycle: "monthly",
          resetAt: null,
          note: null,
        },
        localUsage: {
          todayRuns: 4,
          cycleRuns: 10,
          activeRuns: 1,
          todayTokens: 10000,
          cycleTokens: 50000,
          todayCostUsd: 0.4,
          cycleCostUsd: 4,
          lastUsedAt: 1_765_000_000_000,
        },
      }),
      makeItem({
        id: "antigravity",
        displayName: "Antigravity ACP",
        quota: {
          availability: "available",
          source: "local_budget",
          unit: "requests",
          used: 88,
          limit: 100,
          remaining: 12,
          ratio: 0.88,
          percent: 88,
          level: "critical",
          levelLabel: "接近上限",
          resetCycle: "daily",
          resetAt: null,
          note: null,
        },
        localUsage: {
          todayRuns: 88,
          cycleRuns: 88,
          activeRuns: 0,
          todayTokens: 5000,
          cycleTokens: 5000,
          todayCostUsd: 0.2,
          cycleCostUsd: 0.2,
          lastUsedAt: 1_765_000_000_000,
        },
      }),
      makeItem({
        id: "disabled-cli",
        displayName: "Disabled CLI",
        enabled: false,
        available: false,
        quota: {
          availability: "available",
          source: "provider_api",
          unit: "requests",
          used: 100,
          limit: 100,
          remaining: 0,
          ratio: 1,
          percent: 100,
          level: "critical",
          levelLabel: "已达上限",
          resetCycle: "daily",
          resetAt: null,
          note: null,
        },
      }),
      makeItem({
        id: "studio-daily-budget",
        providerId: "studio",
        displayName: "工作台每日预算",
        kind: "studio_budget",
        roles: [],
        quota: {
          availability: "available",
          source: "local_budget",
          unit: "usd",
          used: 0.6,
          limit: 10,
          remaining: 9.4,
          ratio: 0.06,
          percent: 6,
          level: "plenty",
          levelLabel: "充裕",
          resetCycle: "daily",
          resetAt: null,
          note: null,
        },
        localUsage: {
          todayRuns: 92,
          cycleRuns: 92,
          activeRuns: 1,
          todayTokens: 15000,
          cycleTokens: 15000,
          todayCostUsd: 0.6,
          cycleCostUsd: 0.6,
          lastUsedAt: 1_765_000_000_000,
        },
      }),
    ]);

    expect(mixedOverall.level).toBe("critical");
    expect(mixedOverall.label).toBe("接近上限");
    expect(mixedOverall.percent).toBe(88);
    expect(mixedOverall.bottleneckId).toBe("antigravity");
    expect(mixedOverall.bottleneckName).toBe("Antigravity ACP");
    expect(mixedOverall.enabledCount).toBe(3);
    expect(mixedOverall.measurableCount).toBe(3);
    expect(mixedOverall.unavailableCount).toBe(0);
    // Does not double-count studio_budget local stats on top of provider stats
    expect(mixedOverall.totalTodayRuns).toBe(92);
    expect(mixedOverall.totalTodayTokens).toBe(15000);
    expect(mixedOverall.totalTodayCostUsd).toBeCloseTo(0.6, 5);
  });

  it("computes reset window boundaries for daily / weekly / monthly / rolling_5h / unknown", () => {
    const fixedNow = new Date(2026, 11, 10, 14, 30, 0, 0).getTime(); // 2026-12-10 14:30 local
    const dayStart = computeResetWindowStart("daily", fixedNow);
    const dayNext = computeNextResetAt("daily", fixedNow);
    expect(dayStart).toBe(new Date(2026, 11, 10, 0, 0, 0, 0).getTime());
    expect(dayNext).toBe(new Date(2026, 11, 11, 0, 0, 0, 0).getTime());

    const rollingStart = computeResetWindowStart("rolling_5h", fixedNow);
    expect(rollingStart).toBe(fixedNow - 5 * 3600 * 1000);
    expect(computeNextResetAt("rolling_5h", fixedNow)).toBe(fixedNow + 5 * 3600 * 1000);

    const monthStart = computeResetWindowStart("monthly", fixedNow);
    const monthNext = computeNextResetAt("monthly", fixedNow);
    expect(monthStart).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
    expect(monthNext).toBe(new Date(2027, 0, 1, 0, 0, 0, 0).getTime());

    expect(computeNextResetAt("unknown", fixedNow)).toBeNull();
    expect(computeNextResetAt("billing_cycle", fixedNow)).toBeNull();
  });

  it("validates API query, update config, summary response, and external snapshot schemas strictly", () => {
    expect(GetSubscriptionUsageQuerySchema.safeParse({}).success).toBe(true);
    expect(GetSubscriptionUsageQuerySchema.safeParse({ refresh: "1" }).success).toBe(true);
    expect(GetSubscriptionUsageQuerySchema.safeParse({ refresh: "invalid" }).success).toBe(false);

    expect(
      UpdateSubscriptionQuotaConfigSchema.safeParse({
        planLabel: "OpenCode Go",
        quotaUnit: "usd",
        quotaLimit: 20,
        resetCycle: "monthly",
        note: "手动登记月度订阅预算",
      }).success,
    ).toBe(true);

    expect(
      UpdateSubscriptionQuotaConfigSchema.safeParse({
        quotaUnit: "usd",
        quotaLimit: -10,
      }).success,
    ).toBe(false);

    expect(
      UpdateSubscriptionQuotaConfigSchema.safeParse({
        resetCycle: "yearly",
      }).success,
    ).toBe(false);

    const summary = SubscriptionUsageSummarySchema.safeParse({
      generatedAt: 1_765_000_000_000,
      overall: aggregateOverallUsage([makeItem({ id: "opencode2", displayName: "OpenCode ACP" })]),
      items: [makeItem({ id: "opencode2", displayName: "OpenCode ACP" })],
      dailyBudgetUsd: 0,
    });
    expect(summary.success).toBe(true);

    const snapshot = ProviderQuotaSnapshotFileSchema.safeParse({
      providers: {
        opencode2: {
          planLabel: "OpenCode Go",
          unit: "usd",
          used: 6.5,
          limit: 20,
          resetCycle: "monthly",
          resetAt: 1_767_225_600_000,
          source: "provider_api",
        },
      },
    });
    expect(snapshot.success).toBe(true);
  });

  it("validates multi-window quota breakdowns in SubscriptionQuotaWindowSchema and summary/snapshot schemas", () => {
    const win = SubscriptionQuotaWindowSchema.safeParse({
      id: "gemini-weekly",
      label: "Gemini Models · 每周",
      group: "Gemini Models",
      resetCycle: "weekly",
      usedPercent: 72,
      remainingPercent: 28,
      level: "elevated",
      levelLabel: "偏高",
      resetAt: 1_765_500_000_000,
    });
    expect(win.success).toBe(true);

    const invalidWin = SubscriptionQuotaWindowSchema.safeParse({
      id: "bad",
      label: "Bad",
      resetCycle: "weekly",
      usedPercent: 150,
      remainingPercent: -50,
      level: "critical",
      levelLabel: "已达上限",
      resetAt: null,
    });
    expect(invalidWin.success).toBe(false);

    const withWindows = SubscriptionUsageSummarySchema.safeParse({
      generatedAt: 1_765_000_000_000,
      overall: aggregateOverallUsage([
        makeItem({
          id: "antigravity",
          displayName: "Antigravity ACP",
          quota: {
            availability: "available",
            source: "cli_probe",
            unit: "percent",
            used: 72,
            limit: 100,
            remaining: 28,
            ratio: 0.72,
            percent: 72,
            level: "elevated",
            levelLabel: "偏高",
            resetCycle: "weekly",
            resetAt: 1_765_500_000_000,
            note: null,
            windows: [
              {
                id: "gemini-weekly",
                label: "Gemini Models · 每周",
                group: "Gemini Models",
                resetCycle: "weekly",
                usedPercent: 72,
                remainingPercent: 28,
                level: "elevated",
                levelLabel: "偏高",
                resetAt: 1_765_500_000_000,
              },
              {
                id: "gemini-5h",
                label: "Gemini Models · 5小时",
                group: "Gemini Models",
                resetCycle: "rolling_5h",
                usedPercent: 1,
                remainingPercent: 99,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: 1_765_018_000_000,
              },
            ],
          },
        }),
      ]),
      items: [
        makeItem({
          id: "antigravity",
          displayName: "Antigravity ACP",
          quota: {
            availability: "available",
            source: "cli_probe",
            unit: "percent",
            used: 72,
            limit: 100,
            remaining: 28,
            ratio: 0.72,
            percent: 72,
            level: "elevated",
            levelLabel: "偏高",
            resetCycle: "weekly",
            resetAt: 1_765_500_000_000,
            note: null,
            windows: [
              {
                id: "gemini-weekly",
                label: "Gemini Models · 每周",
                group: "Gemini Models",
                resetCycle: "weekly",
                usedPercent: 72,
                remainingPercent: 28,
                level: "elevated",
                levelLabel: "偏高",
                resetAt: 1_765_500_000_000,
              },
            ],
          },
        }),
      ],
      dailyBudgetUsd: 0,
    });
    expect(withWindows.success).toBe(true);
    if (withWindows.success) {
      expect(withWindows.data.items[0]?.quota.windows).toHaveLength(1);
    }
  });
});
