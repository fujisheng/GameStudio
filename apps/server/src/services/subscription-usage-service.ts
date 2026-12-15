import fs from "node:fs";
import type Database from "better-sqlite3";
import {
  aggregateOverallUsage,
  classifyUsageRange,
  computeNextResetAt,
  computeResetWindowStart,
  ProviderQuotaSnapshotFileSchema,
  SubscriptionUsageSummarySchema,
  type LocalProviderUsage,
  type ProviderQuotaSnapshotEntry,
  type QuotaPoolCooldown,
  type QuotaResetCycle,
  type QuotaUnit,
  type SubscriptionQuotaItem,
  type SubscriptionQuotaMetrics,
  type SubscriptionUsageSummary,
  type UpdateSubscriptionQuotaConfigInput,
} from "@gamestudio/protocol";
import type { DiscoveredProviderInfo } from "../scheduling/runtime-driver.js";
import type { StudioSettings } from "./dispatcher-service.js";
import { ServiceError } from "./json-helpers.js";

export interface SubscriptionQuotaProbe {
  id: string;
  providerId: string;
  /** When true, only runs if this provider is already discovered or configured. */
  onlyWhenEnabled?: boolean;
  probe: (options: { forceRefresh?: boolean }) => Promise<ProviderQuotaSnapshotEntry | null>;
}

export interface SubscriptionUsageServiceDeps {
  db: Database.Database;
  listProviders: (forceRefresh?: boolean) => Promise<DiscoveredProviderInfo[]>;
  getSettings: () => StudioSettings;
  listQuotaCooldowns?: () => QuotaPoolCooldown[];
  probes?: SubscriptionQuotaProbe[];
  quotaSnapshotFilePath?: string | null;
  summaryCacheTtlMs?: number;
  now?: () => number;
}

interface QuotaConfigRow {
  provider_id: string;
  plan_label: string | null;
  quota_unit: QuotaUnit | null;
  quota_limit: number | null;
  reset_cycle: QuotaResetCycle;
  note: string | null;
  updated_at: number;
}

interface JobAggRow {
  provider_id: string;
  runs: number;
  active_runs: number;
  tokens: number;
  cost_usd: number;
  last_used_at: number | null;
}

interface AssignmentAggRow {
  provider_id: string;
  runs: number;
  active_runs: number;
  last_used_at: number | null;
}

const VALID_PROVIDER_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const BUILTIN_PLAN_HINTS: Readonly<Record<string, string>> = {
  opencode2: "OpenCode ACP 订阅",
  antigravity: "Antigravity ACP 订阅",
  claude: "Claude Code 订阅",
  codex: "Codex CLI 订阅",
};

function defaultDisplayName(providerId: string): string {
  switch (providerId) {
    case "opencode2":
      return "OpenCode ACP";
    case "antigravity":
      return "Antigravity ACP";
    case "claude":
      return "Claude Code";
    case "codex":
      return "Codex CLI";
    default:
      return providerId;
  }
}

function normalizeProviderKey(raw: string): string {
  return raw.trim();
}

function readSnapshotFile(
  filePath: string | null | undefined,
): { entries: Map<string, ProviderQuotaSnapshotEntry>; error: string | null } {
  const entries = new Map<string, ProviderQuotaSnapshotEntry>();
  if (!filePath || !filePath.trim()) {
    return { entries, error: null };
  }
  const trimmed = filePath.trim();
  if (!fs.existsSync(trimmed)) {
    return { entries, error: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(trimmed, "utf8")) as unknown;
    const parsed = ProviderQuotaSnapshotFileSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        entries,
        error: "外部额度快照文件格式无效，已回落为本地统计",
      };
    }
    for (const [providerId, entry] of Object.entries(parsed.data.providers)) {
      entries.set(normalizeProviderKey(providerId), entry);
    }
    return { entries, error: null };
  } catch {
    return {
      entries,
      error: "无法解析外部额度快照文件，已回落为本地统计",
    };
  }
}

export class SubscriptionUsageService {
  private readonly db: Database.Database;
  private readonly nowFn: () => number;
  private readonly probes: SubscriptionQuotaProbe[];
  private readonly quotaSnapshotFilePath: string | null;
  private readonly summaryCacheTtlMs: number;
  private cachedSummary: { value: SubscriptionUsageSummary; fetchedAt: number } | null =
    null;
  private inFlightSummary: Promise<SubscriptionUsageSummary> | null = null;
  private closed = false;

  constructor(private readonly deps: SubscriptionUsageServiceDeps) {
    this.db = deps.db;
    this.nowFn = deps.now ?? (() => Date.now());
    this.probes = deps.probes ?? [];
    this.summaryCacheTtlMs = deps.summaryCacheTtlMs ?? 60_000;
    this.quotaSnapshotFilePath =
      deps.quotaSnapshotFilePath !== undefined
        ? deps.quotaSnapshotFilePath
        : (process.env.STUDIO_SUBSCRIPTION_QUOTA_FILE?.trim() || null);
  }

  markClosed(): void {
    this.closed = true;
  }

  /**
   * Synchronous non-blocking quota summary accessor for scheduler hot paths.
   * Returns cached summary immediately (0ms) and triggers async background refresh if missing/stale.
   */
  getCachedSummaryForHotPath(): SubscriptionUsageSummary | null {
    if (this.closed || !this.db.open) {
      return this.cachedSummary?.value ?? null;
    }
    const now = this.nowFn();
    if (
      !this.cachedSummary ||
      now - this.cachedSummary.fetchedAt >= this.summaryCacheTtlMs
    ) {
      this.warmupInBackground();
    }
    return this.cachedSummary?.value ?? null;
  }

  warmupInBackground(): void {
    if (this.closed || !this.db.open || this.inFlightSummary) {
      return;
    }
    void this.getSummary({ forceRefresh: false }).catch(() => undefined);
  }

  upsertProviderQuotaConfig(
    providerIdRaw: string,
    patch: UpdateSubscriptionQuotaConfigInput,
  ): void {
    const providerId = normalizeProviderKey(providerIdRaw);
    if (!VALID_PROVIDER_ID_RE.test(providerId)) {
      throw new ServiceError("无效的订阅提供方 ID", 400, "INVALID_PROVIDER_ID");
    }

    const existing = this.db
      .prepare(
        "SELECT * FROM subscription_quota_configs WHERE provider_id = ?",
      )
      .get(providerId) as QuotaConfigRow | undefined;

    const nextPlanLabel =
      patch.planLabel !== undefined
        ? (patch.planLabel?.trim() || null)
        : (existing?.plan_label ?? null);
    const nextQuotaUnit =
      patch.quotaUnit !== undefined
        ? patch.quotaUnit
        : (existing?.quota_unit ?? null);
    const nextQuotaLimit =
      patch.quotaLimit !== undefined
        ? (patch.quotaLimit !== null && patch.quotaLimit > 0
            ? patch.quotaLimit
            : null)
        : (existing?.quota_limit ?? null);
    const nextResetCycle: QuotaResetCycle =
      patch.resetCycle !== undefined
        ? patch.resetCycle
        : (existing?.reset_cycle ?? "unknown");
    const nextNote =
      patch.note !== undefined
        ? (patch.note?.trim() || null)
        : (existing?.note ?? null);

    const isAllEmpty =
      nextPlanLabel === null &&
      nextQuotaUnit === null &&
      nextQuotaLimit === null &&
      nextResetCycle === "unknown" &&
      nextNote === null;

    if (isAllEmpty) {
      this.db
        .prepare("DELETE FROM subscription_quota_configs WHERE provider_id = ?")
        .run(providerId);
      this.cachedSummary = null;
      return;
    }

    this.db
      .prepare(
        `INSERT INTO subscription_quota_configs (
           provider_id, plan_label, quota_unit, quota_limit, reset_cycle, note, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           plan_label = excluded.plan_label,
           quota_unit = excluded.quota_unit,
           quota_limit = excluded.quota_limit,
           reset_cycle = excluded.reset_cycle,
           note = excluded.note,
           updated_at = excluded.updated_at`,
      )
      .run(
        providerId,
        nextPlanLabel,
        nextQuotaUnit,
        nextQuotaLimit,
        nextResetCycle,
        nextNote,
        this.nowFn(),
      );
    this.cachedSummary = null;
  }

  private queryLocalUsageForWindow(sinceMs: number): Map<
    string,
    {
      runs: number;
      activeRuns: number;
      tokens: number;
      costUsd: number;
      lastUsedAt: number | null;
    }
  > {
    const map = new Map<
      string,
      {
        runs: number;
        activeRuns: number;
        tokens: number;
        costUsd: number;
        lastUsedAt: number | null;
      }
    >();

    const jobRows = this.db
      .prepare(
        `SELECT agent_id AS provider_id,
                COUNT(*) AS runs,
                SUM(CASE WHEN status IN ('queued', 'starting', 'running', 'needs_input') THEN 1 ELSE 0 END) AS active_runs,
                COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) AS tokens,
                COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS cost_usd,
                MAX(COALESCE(finished_at, updated_at, created_at)) AS last_used_at
         FROM orca_worker_jobs
         WHERE created_at >= ?
         GROUP BY agent_id`,
      )
      .all(sinceMs) as JobAggRow[];

    for (const row of jobRows) {
      const key = normalizeProviderKey(row.provider_id || "");
      if (!key) continue;
      map.set(key, {
        runs: Number(row.runs ?? 0),
        activeRuns: Number(row.active_runs ?? 0),
        tokens: Number(row.tokens ?? 0),
        costUsd: Number(Number(row.cost_usd ?? 0).toFixed(6)),
        lastUsedAt: row.last_used_at ? Number(row.last_used_at) : null,
      });
    }

    const assignmentRows = this.db
      .prepare(
        `SELECT provider_id,
                COUNT(*) AS runs,
                SUM(CASE WHEN status IN ('pending', 'running') THEN 1 ELSE 0 END) AS active_runs,
                MAX(COALESCE(ended_at, started_at, created_at)) AS last_used_at
         FROM scheduling_assignments
         WHERE created_at >= ?
         GROUP BY provider_id`,
      )
      .all(sinceMs) as AssignmentAggRow[];

    for (const row of assignmentRows) {
      const key = normalizeProviderKey(row.provider_id || "");
      if (!key) continue;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          runs: Number(row.runs ?? 0),
          activeRuns: Number(row.active_runs ?? 0),
          tokens: 0,
          costUsd: 0,
          lastUsedAt: row.last_used_at ? Number(row.last_used_at) : null,
        });
      } else {
        existing.runs = Math.max(existing.runs, Number(row.runs ?? 0));
        existing.activeRuns = Math.max(
          existing.activeRuns,
          Number(row.active_runs ?? 0),
        );
        if (row.last_used_at) {
          existing.lastUsedAt = Math.max(
            existing.lastUsedAt ?? 0,
            Number(row.last_used_at),
          );
        }
      }
    }

    return map;
  }

  private queryProviderCycleUsage(
    providerId: string,
    sinceMs: number,
  ): { runs: number; tokens: number; costUsd: number; lastUsedAt: number | null } {
    const jobRow = this.db
      .prepare(
        `SELECT COUNT(*) AS runs,
                COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) AS tokens,
                COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS cost_usd,
                MAX(COALESCE(finished_at, updated_at, created_at)) AS last_used_at
         FROM orca_worker_jobs
         WHERE agent_id = ? AND created_at >= ?`,
      )
      .get(providerId, sinceMs) as
      | {
          runs: number;
          tokens: number;
          cost_usd: number;
          last_used_at: number | null;
        }
      | undefined;

    const asgRow = this.db
      .prepare(
        `SELECT COUNT(*) AS runs,
                MAX(COALESCE(ended_at, started_at, created_at)) AS last_used_at
         FROM scheduling_assignments
         WHERE provider_id = ? AND created_at >= ?`,
      )
      .get(providerId, sinceMs) as
      | { runs: number; last_used_at: number | null }
      | undefined;

    const jobLast = jobRow?.last_used_at ? Number(jobRow.last_used_at) : null;
    const asgLast = asgRow?.last_used_at ? Number(asgRow.last_used_at) : null;
    const lastUsedAt =
      jobLast !== null && asgLast !== null
        ? Math.max(jobLast, asgLast)
        : (jobLast ?? asgLast);

    return {
      runs: Math.max(Number(jobRow?.runs ?? 0), Number(asgRow?.runs ?? 0)),
      tokens: Number(jobRow?.tokens ?? 0),
      costUsd: Number(Number(jobRow?.cost_usd ?? 0).toFixed(6)),
      lastUsedAt,
    };
  }

  private async runExternalProbes(
    forceRefresh: boolean,
    baseEnabledIds: ReadonlySet<string>,
  ): Promise<{
    snapshots: Map<string, ProviderQuotaSnapshotEntry>;
    probeErrors: Map<string, string>;
  }> {
    const { entries: snapshots } = readSnapshotFile(this.quotaSnapshotFilePath);
    const probeErrors = new Map<string, string>();

    const eligibleProbes = this.probes.filter(
      (p) => !p.onlyWhenEnabled || baseEnabledIds.has(normalizeProviderKey(p.providerId)),
    );
    if (eligibleProbes.length === 0) {
      return { snapshots, probeErrors };
    }

    await Promise.all(
      eligibleProbes.map(async (p) => {
        try {
          const result = await p.probe({ forceRefresh });
          if (result) {
            snapshots.set(normalizeProviderKey(p.providerId), result);
          }
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : "远端额度探测失败";
          probeErrors.set(normalizeProviderKey(p.providerId), msg);
        }
      }),
    );

    return { snapshots, probeErrors };
  }

  async getSummary(options?: { forceRefresh?: boolean }): Promise<SubscriptionUsageSummary> {
    const forceRefresh = options?.forceRefresh === true;
    if (!forceRefresh && this.inFlightSummary) {
      return this.inFlightSummary;
    }
    const computePromise = this.computeSummary(forceRefresh).then((parsed) => {
      this.cachedSummary = { value: parsed, fetchedAt: this.nowFn() };
      return parsed;
    });
    if (forceRefresh) {
      return computePromise;
    }
    const tracked = computePromise.finally(() => {
      if (this.inFlightSummary === tracked) {
        this.inFlightSummary = null;
      }
    });
    this.inFlightSummary = tracked;
    return tracked;
  }

  private async computeSummary(
    forceRefresh: boolean,
  ): Promise<SubscriptionUsageSummary> {
    if (this.closed || !this.db.open) {
      throw new Error("SubscriptionUsageService closed");
    }
    const now = this.nowFn();
    const settings = this.deps.getSettings();

    let discovered: DiscoveredProviderInfo[] = [];
    try {
      discovered = await this.deps.listProviders(forceRefresh);
    } catch {
      discovered = [];
    }
    if (this.closed || !this.db.open) {
      throw new Error("SubscriptionUsageService closed");
    }

    const configRows = this.db
      .prepare("SELECT * FROM subscription_quota_configs")
      .all() as QuotaConfigRow[];
    const configByProvider = new Map<string, QuotaConfigRow>();
    for (const row of configRows) {
      configByProvider.set(normalizeProviderKey(row.provider_id), row);
    }

    const todayStart = computeResetWindowStart("daily", now);
    const todayMap = this.queryLocalUsageForWindow(todayStart);

    const providerMap = new Map<string, DiscoveredProviderInfo>();
    for (const p of discovered) {
      providerMap.set(normalizeProviderKey(p.id), p);
    }

    const enabledIds = new Set<string>();
    for (const p of discovered) {
      if (p.available) {
        enabledIds.add(normalizeProviderKey(p.id));
      }
    }
    if (settings.dispatcherAgent.trim()) {
      enabledIds.add(normalizeProviderKey(settings.dispatcherAgent));
    }
    if (settings.workerAgent.trim()) {
      enabledIds.add(normalizeProviderKey(settings.workerAgent));
    }
    for (const [pid, cfg] of configByProvider.entries()) {
      if (cfg.quota_limit !== null && cfg.quota_limit > 0) {
        enabledIds.add(pid);
      }
    }

    const { snapshots, probeErrors } = await this.runExternalProbes(
      forceRefresh,
      enabledIds,
    );
    if (this.closed || !this.db.open) {
      throw new Error("SubscriptionUsageService closed");
    }

    for (const pid of snapshots.keys()) {
      enabledIds.add(pid);
    }

    const orderedProviderIds = Array.from(enabledIds).sort((a, b) => {
      const aRole =
        a === settings.dispatcherAgent || a === settings.workerAgent ? 0 : 1;
      const bRole =
        b === settings.dispatcherAgent || b === settings.workerAgent ? 0 : 1;
      if (aRole !== bRole) return aRole - bRole;
      return a.localeCompare(b);
    });

    const items: SubscriptionQuotaItem[] = [];

    for (const providerId of orderedProviderIds) {
      const discoveredInfo = providerMap.get(providerId) ?? null;
      const cfg = configByProvider.get(providerId) ?? null;
      const snapshot = snapshots.get(providerId) ?? null;
      const probeError = probeErrors.get(providerId) ?? null;

      const roles: Array<"coordinator" | "worker"> = [];
      if (settings.dispatcherAgent.trim() === providerId) {
        roles.push("coordinator");
      }
      if (settings.workerAgent.trim() === providerId) {
        roles.push("worker");
      }

      const effectiveResetCycle: QuotaResetCycle =
        snapshot?.resetCycle ?? cfg?.reset_cycle ?? "unknown";
      const cycleStart = computeResetWindowStart(effectiveResetCycle, now);
      const cycleAgg = this.queryProviderCycleUsage(providerId, cycleStart);
      const todayAgg = todayMap.get(providerId);

      const localUsage: LocalProviderUsage = {
        todayRuns: todayAgg?.runs ?? 0,
        cycleRuns: Math.max(cycleAgg.runs, todayAgg?.runs ?? 0),
        activeRuns: todayAgg?.activeRuns ?? 0,
        todayTokens: todayAgg?.tokens ?? 0,
        cycleTokens: Math.max(cycleAgg.tokens, todayAgg?.tokens ?? 0),
        todayCostUsd: todayAgg?.costUsd ?? 0,
        cycleCostUsd: Math.max(cycleAgg.costUsd, todayAgg?.costUsd ?? 0),
        lastUsedAt:
          cycleAgg.lastUsedAt ?? todayAgg?.lastUsedAt ?? null,
      };

      const hasLocalActivity =
        localUsage.cycleRuns > 0 ||
        localUsage.cycleTokens > 0 ||
        localUsage.cycleCostUsd > 0;

      let quota: SubscriptionQuotaMetrics;

      if (snapshot) {
        const classified = classifyUsageRange(snapshot.used, snapshot.limit);
        const resetCycle = snapshot.resetCycle ?? "unknown";
        quota = {
          availability: classified.ratio !== null ? "available" : "unavailable",
          source: snapshot.source ?? "provider_api",
          unit: snapshot.unit,
          used: snapshot.used,
          limit: snapshot.limit,
          remaining: classified.remaining,
          ratio: classified.ratio,
          percent: classified.percent,
          level: classified.level,
          levelLabel: classified.levelLabel,
          resetCycle,
          resetAt:
            snapshot.resetAt !== undefined
              ? snapshot.resetAt
              : computeNextResetAt(resetCycle, now),
          note: snapshot.note ?? null,
          ...(snapshot.windows && snapshot.windows.length > 0
            ? { windows: snapshot.windows }
            : {}),
        };
      } else if (
        cfg &&
        cfg.quota_limit !== null &&
        cfg.quota_limit > 0 &&
        cfg.quota_unit !== null
      ) {
        let measuredUsed: number | null = null;
        if (cfg.quota_unit === "usd") {
          measuredUsed = localUsage.cycleCostUsd;
        } else if (cfg.quota_unit === "tokens") {
          measuredUsed = localUsage.cycleTokens;
        } else if (cfg.quota_unit === "requests") {
          measuredUsed = localUsage.cycleRuns;
        }

        if (measuredUsed !== null) {
          const classified = classifyUsageRange(measuredUsed, cfg.quota_limit);
          quota = {
            availability: "available",
            source: "local_budget",
            unit: cfg.quota_unit,
            used: measuredUsed,
            limit: cfg.quota_limit,
            remaining: classified.remaining,
            ratio: classified.ratio,
            percent: classified.percent,
            level: classified.level,
            levelLabel: classified.levelLabel,
            resetCycle: cfg.reset_cycle,
            resetAt: computeNextResetAt(cfg.reset_cycle, now),
            note: cfg.note ?? "按本机记录与手动配置上限统计",
          };
        } else {
          quota = {
            availability: hasLocalActivity ? "partial" : "unavailable",
            source: hasLocalActivity ? "local_estimate" : "unavailable",
            unit: cfg.quota_unit,
            used: null,
            limit: cfg.quota_limit,
            remaining: null,
            ratio: null,
            percent: null,
            level: "unknown",
            levelLabel: "未知",
            resetCycle: cfg.reset_cycle,
            resetAt: computeNextResetAt(cfg.reset_cycle, now),
            note:
              cfg.note ??
              "已配置上限，但当前单位无法仅靠本机统计计算实际消耗",
          };
        }
      } else {
        const baseNote = probeError
          ? `远端额度拉取失败：${probeError}`
          : hasLocalActivity
            ? "该订阅暂未提供远端额度接口，当前仅展示本机统计"
            : "该订阅暂未提供远端额度接口，额度上限未知";
        quota = {
          availability: hasLocalActivity ? "partial" : "unavailable",
          source: hasLocalActivity ? "local_estimate" : "unavailable",
          unit: null,
          used: null,
          limit: null,
          remaining: null,
          ratio: null,
          percent: null,
          level: "unknown",
          levelLabel: "未知",
          resetCycle: cfg?.reset_cycle ?? "unknown",
          resetAt: computeNextResetAt(cfg?.reset_cycle ?? "unknown", now),
          note: cfg?.note ?? baseNote,
        };
      }

      const activeModel =
        (roles.includes("coordinator") && settings.dispatcherModel.trim()) ||
        (roles.includes("worker") && settings.workerModel.trim()) ||
        null;

      items.push({
        id: providerId,
        providerId,
        displayName:
          discoveredInfo?.displayName ?? defaultDisplayName(providerId),
        planLabel:
          snapshot?.planLabel ??
          cfg?.plan_label ??
          BUILTIN_PLAN_HINTS[providerId] ??
          null,
        kind: "provider",
        enabled: true,
        available: discoveredInfo ? discoveredInfo.available : false,
        roles,
        activeModel,
        modelsCount: discoveredInfo?.models?.length ?? 0,
        version: discoveredInfo?.version ?? null,
        quota,
        localUsage,
        error: discoveredInfo?.error ?? probeError ?? null,
      });
    }

    if (settings.dailyBudgetUsd > 0) {
      let studioTodayRuns = 0;
      let studioActiveRuns = 0;
      let studioTodayTokens = 0;
      let studioTodayCostUsd = 0;
      let studioLastUsedAt: number | null = null;
      for (const agg of todayMap.values()) {
        studioTodayRuns += agg.runs;
        studioActiveRuns += agg.activeRuns;
        studioTodayTokens += agg.tokens;
        studioTodayCostUsd += agg.costUsd;
        if (agg.lastUsedAt) {
          studioLastUsedAt = Math.max(studioLastUsedAt ?? 0, agg.lastUsedAt);
        }
      }
      studioTodayCostUsd = Number(studioTodayCostUsd.toFixed(6));

      const budgetClassified = classifyUsageRange(
        studioTodayCostUsd,
        settings.dailyBudgetUsd,
      );

      items.push({
        id: "studio-daily-budget",
        providerId: "studio",
        displayName: "工作台每日预算",
        planLabel: "全局预算上限",
        kind: "studio_budget",
        enabled: true,
        available: true,
        roles: [],
        activeModel: null,
        modelsCount: 0,
        version: null,
        quota: {
          availability: "available",
          source: "local_budget",
          unit: "usd",
          used: studioTodayCostUsd,
          limit: settings.dailyBudgetUsd,
          remaining: budgetClassified.remaining,
          ratio: budgetClassified.ratio,
          percent: budgetClassified.percent,
          level: budgetClassified.level,
          levelLabel: budgetClassified.levelLabel,
          resetCycle: "daily",
          resetAt: computeNextResetAt("daily", now),
          note: "按工作台今日估算成本与设置中心每日预算计算",
        },
        localUsage: {
          todayRuns: studioTodayRuns,
          cycleRuns: studioTodayRuns,
          activeRuns: studioActiveRuns,
          todayTokens: studioTodayTokens,
          cycleTokens: studioTodayTokens,
          todayCostUsd: studioTodayCostUsd,
          cycleCostUsd: studioTodayCostUsd,
          lastUsedAt: studioLastUsedAt,
        },
        error: null,
      });
    }

    const overall = aggregateOverallUsage(items);
    const cooldowns = this.deps.listQuotaCooldowns?.();
    const payload: SubscriptionUsageSummary = {
      generatedAt: now,
      overall,
      items,
      dailyBudgetUsd: settings.dailyBudgetUsd,
      ...(cooldowns && cooldowns.length > 0 ? { quotaCooldowns: cooldowns } : {}),
    };

    return SubscriptionUsageSummarySchema.parse(payload);
  }
}
