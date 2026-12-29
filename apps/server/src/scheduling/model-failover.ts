import type Database from "better-sqlite3";
import {
  compareCapabilityTiers,
  getSchedulingTaskTypeMeta,
  inferModelCapabilityTier,
  normalizeTaskTypeRoutingConfig,
  redactSensitiveText,
  resolveTaskRequiredCapabilityTier,
  stripModelVariantSuffix,
  type ModelCapabilityTier,
  type ModelFallbackPolicy,
  type ModelSwitchMode,
  type QuotaPoolCooldown,
  type QuotaPoolCooldownSource,
  type SchedulingTaskType,
  type SubscriptionUsageSummary,
  type TaskTypeRoutingConfig,
  type TaskTypeRoutingRule,
} from "@gamestudio/protocol";
import {
  resolveProviderFailoverProfile,
  type ProviderFailoverProfile,
} from "./acp-provider-registry.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";

const DEFAULT_COOLDOWN_MS = 30 * 60_000;
export const DEFAULT_MAX_HANDOFF_HOPS = 3;

interface CooldownRow {
  quota_pool_key: string;
  provider_id: string;
  pool_id: string;
  exhausted_at: number;
  cooldown_until: number;
  reset_hint: string | null;
  last_error: string;
  source: string;
}

function mapCooldownRow(row: CooldownRow): QuotaPoolCooldown {
  return {
    quotaPoolKey: row.quota_pool_key,
    providerId: row.provider_id,
    poolId: row.pool_id,
    exhaustedAt: row.exhausted_at,
    cooldownUntil: row.cooldown_until,
    resetHint: row.reset_hint ?? null,
    lastError: row.last_error ?? "",
    source:
      row.source === "usage_probe" || row.source === "manual"
        ? row.source
        : "runtime_error",
  };
}

/**
 * Persists per-(providerId, poolId) quota cooldowns in SQLite so exhausted subscription
 * pools (e.g. opencode2:google-ai-plan) are skipped cleanly across retries & restarts
 * without affecting sibling pools (e.g. opencode2:opencode-go).
 */
export class QuotaCooldownRegistry {
  constructor(private readonly db: Database.Database) {}

  buildPoolKey(providerId: string, poolId: string): string {
    return `${providerId.trim()}:${poolId.trim() || "default"}`;
  }

  markPoolExhausted(input: {
    providerId: string;
    poolId: string;
    lastError: string;
    resetHint?: string | null;
    cooldownMs?: number;
    source?: QuotaPoolCooldownSource;
    now?: number;
  }): QuotaPoolCooldown {
    const now = input.now ?? Date.now();
    const providerId = input.providerId.trim();
    const poolId = input.poolId.trim() || "default";
    const key = this.buildPoolKey(providerId, poolId);
    const cooldownMs = Math.max(60_000, input.cooldownMs ?? DEFAULT_COOLDOWN_MS);
    const cooldownUntil = now + cooldownMs;
    const source: QuotaPoolCooldownSource = input.source ?? "runtime_error";

    this.db
      .prepare(
        `INSERT INTO scheduling_quota_cooldowns (
           quota_pool_key, provider_id, pool_id, exhausted_at, cooldown_until,
           reset_hint, last_error, source, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(quota_pool_key) DO UPDATE SET
           exhausted_at = excluded.exhausted_at,
           cooldown_until = MAX(scheduling_quota_cooldowns.cooldown_until, excluded.cooldown_until),
           reset_hint = COALESCE(excluded.reset_hint, scheduling_quota_cooldowns.reset_hint),
           last_error = excluded.last_error,
           source = excluded.source,
           updated_at = excluded.updated_at`,
      )
      .run(
        key,
        providerId,
        poolId,
        now,
        cooldownUntil,
        input.resetHint ?? null,
        redactSensitiveText(input.lastError).slice(0, 600),
        source,
        now,
      );

    return this.isPoolCooled(providerId, poolId, now)!;
  }

  isPoolCooled(
    providerId: string,
    poolId: string,
    now: number = Date.now(),
  ): QuotaPoolCooldown | null {
    const key = this.buildPoolKey(providerId, poolId);
    const row = this.db
      .prepare("SELECT * FROM scheduling_quota_cooldowns WHERE quota_pool_key = ?")
      .get(key) as CooldownRow | undefined;
    if (!row) return null;
    if (row.cooldown_until <= now) {
      this.db
        .prepare("DELETE FROM scheduling_quota_cooldowns WHERE quota_pool_key = ?")
        .run(key);
      return null;
    }
    return mapCooldownRow(row);
  }

  listActiveCooldowns(now: number = Date.now()): QuotaPoolCooldown[] {
    this.db
      .prepare("DELETE FROM scheduling_quota_cooldowns WHERE cooldown_until <= ?")
      .run(now);
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_quota_cooldowns ORDER BY cooldown_until ASC",
      )
      .all() as CooldownRow[];
    return rows.map(mapCooldownRow);
  }

  clearCooldown(quotaPoolKey: string): boolean {
    const info = this.db
      .prepare("DELETE FROM scheduling_quota_cooldowns WHERE quota_pool_key = ?")
      .run(quotaPoolKey.trim());
    return info.changes > 0;
  }

  /**
   * Checks cached SubscriptionUsageSummary windows against `safetyBufferPercent`.
   * Returns a transient usage-probe cooldown record when any matching window is depleted
   * or below the configured safety reserve (zero extra CLI spawns).
   */
  checkLiveUsageBuffer(
    providerId: string,
    poolId: string,
    usageSummary: SubscriptionUsageSummary | null | undefined,
    safetyBufferPercent: number,
    profile: ProviderFailoverProfile,
    modelId?: string | null,
  ): QuotaPoolCooldown | null {
    if (!usageSummary || !Array.isArray(usageSummary.items)) return null;
    const item = usageSummary.items.find((x) => x.providerId === providerId);
    const windows = item?.quota?.windows;
    if (!item || !Array.isArray(windows) || windows.length === 0) {
      return null;
    }

    const now = Date.now();
    for (const win of windows) {
      const mappedPool = profile.mapUsageWindowToPoolId?.(win.id, modelId);
      if (mappedPool && mappedPool !== poolId) {
        continue;
      }
      if (!mappedPool && poolId !== "default") {
        continue;
      }
      if (
        typeof win.remainingPercent === "number" &&
        Number.isFinite(win.remainingPercent) &&
        win.remainingPercent <= Math.max(0, safetyBufferPercent)
      ) {
        return {
          quotaPoolKey: this.buildPoolKey(providerId, poolId),
          providerId,
          poolId,
          exhaustedAt: usageSummary.generatedAt || now,
          cooldownUntil: win.resetAt && win.resetAt > now ? win.resetAt : now + DEFAULT_COOLDOWN_MS,
          resetHint: win.label || null,
          lastError: `${win.label} 剩余 ${win.remainingPercent}%（已触发 <=${safetyBufferPercent}% 安全余量阈值）`,
          source: "usage_probe",
        };
      }
    }
    return null;
  }
}

export type FailoverCandidateSource =
  | "same_cli_same_model"
  | "cross_cli_same_model"
  | "task_fallback"
  | "global_fallback";

export type FailoverSwitchMode = ModelSwitchMode;

/**
 * Unified model/CLI switch mode resolver shared across Worker failover/handoff
 * and Superintend Coordinator mid-turn/idle switching.
 */
export function resolveModelSwitchMode(input: {
  fromProviderId: string;
  toProviderId: string;
  toModelId?: string | null;
  profile: ProviderFailoverProfile;
}): ModelSwitchMode {
  if (input.fromProviderId.trim() !== input.toProviderId.trim()) {
    return "cross_cli_handoff";
  }
  if (
    input.profile.supportsInSessionModelSwitch &&
    Boolean(input.toModelId?.trim())
  ) {
    return "same_cli_hot_switch";
  }
  return "same_cli_restart";
}

export interface SkippedFailoverCandidate {
  providerId: string;
  modelId: string;
  source: FailoverCandidateSource;
  reason:
    | "same_pool"
    | "visited_pool"
    | "provider_unavailable"
    | "model_unavailable"
    | "pool_exhausted"
    | "free_tier_blocked"
    | "below_capability_floor";
  detail: string;
}

export type FailoverResolutionResult =
  | {
      switched: true;
      mode: FailoverSwitchMode;
      source: FailoverCandidateSource;
      providerId: string;
      modelId: string;
      modelEffort?: string | null;
      modelTier: "t1" | "t2" | "t3";
      poolKey: string;
      requiredTier: "t1" | "t2" | "t3";
      skippedCandidates: SkippedFailoverCandidate[];
    }
  | {
      switched: false;
      stopReason:
        | "disabled"
        | "max_hops_reached"
        | "no_qualified_candidate";
      requiredTier: "t1" | "t2" | "t3";
      skippedCandidates: SkippedFailoverCandidate[];
      userMessage: string;
    };

export interface ResolveFailoverInput {
  currentProviderId: string;
  currentModelId: string | null;
  taskType?: SchedulingTaskType | null;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
  policy: ModelFallbackPolicy;
  taskRouting:
    | TaskTypeRoutingConfig
    | Record<SchedulingTaskType, TaskTypeRoutingRule>;
  providers: DiscoveredProviderInfo[];
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  usageSummary?: SubscriptionUsageSummary | null;
  visitedPools?: ReadonlySet<string>;
  handoffCount?: number;
  maxHandoffHops?: number;
}

/**
 * Deterministic 3-stage quota failover funnel:
 * - P1: Same CLI, different unexhausted pool, identical canonical model (in-session switch when supported)
 * - P2: Cross-CLI, available provider & unexhausted pool, identical canonical model (zero-config!)
 * - P3: Explicit user fallback chain (taskRouting[taskType].fallbacks -> globalFallbacks)
 *       filtered strictly by capability floor & anti-free-downgrade guard.
 */
export class ModelFailoverResolver {
  constructor(private readonly cooldowns: QuotaCooldownRegistry) {}

  resolve(input: ResolveFailoverInput): FailoverResolutionResult {
    const providerMap = new Map<string, DiscoveredProviderInfo>(
      input.providers.map((p) => [p.id, p]),
    );
    const taskType: SchedulingTaskType = input.taskType ?? "coding";
    const maxHops = input.maxHandoffHops ?? DEFAULT_MAX_HANDOFF_HOPS;
    const currentModel =
      (input.currentModelId ?? "").trim() ||
      (providerMap.get(input.currentProviderId)?.defaultModelId ?? "").trim();
    const requiredTier = resolveTaskRequiredCapabilityTier({
      taskType,
      primaryModelId: currentModel || null,
      ticketModelTier: input.ticketModelTier,
    });
    const currentLabel = `${input.currentProviderId}${currentModel ? ` / ${currentModel}` : ""}`;

    if (!input.policy.enabled) {
      return {
        switched: false,
        stopReason: "disabled",
        requiredTier,
        skippedCandidates: [],
        userMessage: `模型「${currentLabel}」达到使用上限；当前设置已禁用额度自动切换，任务已停止并保留现场。`,
      };
    }

    if ((input.handoffCount ?? 0) >= maxHops) {
      return {
        switched: false,
        stopReason: "max_hops_reached",
        requiredTier,
        skippedCandidates: [],
        userMessage: `模型「${currentLabel}」达到使用上限，且连续交接次数已达上限（${maxHops} 次），任务已停止并保留现场以避免环路消耗。`,
      };
    }

    const getProfile = (providerId: string): ProviderFailoverProfile =>
      input.profilesByProvider?.get(providerId) ??
      resolveProviderFailoverProfile(undefined, providerId);

    const currentProfile = getProfile(input.currentProviderId);
    const currentPoolId = currentProfile.extractPoolId(currentModel);
    const currentPoolKey = this.cooldowns.buildPoolKey(
      input.currentProviderId,
      currentPoolId,
    );
    const currentCanonical = currentModel
      ? currentProfile.extractCanonicalModelId(currentModel)
      : "";
    const currentVariantBase = currentCanonical
      ? stripModelVariantSuffix(currentCanonical)
      : "";
    const primaryTier = currentModel
      ? inferModelCapabilityTier(currentModel)
      : (input.ticketModelTier ?? getSchedulingTaskTypeMeta(taskType).recommendedTier);
    const skippedCandidates: SkippedFailoverCandidate[] = [];
    const seenCandidateKeys = new Set<string>();

    const evaluateCandidate = (
      providerId: string,
      rawModelId: string,
      source: FailoverCandidateSource,
      checkCapabilityFloor: boolean,
      tierOverride?: "t3" | "t2" | "t1",
      effort?: string | null,
    ):
      | {
          ok: true;
          providerId: string;
          modelId: string;
          modelEffort?: string | null;
          poolKey: string;
          modelTier: "t1" | "t2" | "t3";
          source: FailoverCandidateSource;
        }
      | { ok: false } => {
      const candidateKey = `${providerId}::${rawModelId}`;
      if (seenCandidateKeys.has(candidateKey)) return { ok: false };
      seenCandidateKeys.add(candidateKey);

      const profile = getProfile(providerId);
      const poolId = profile.extractPoolId(rawModelId);
      const poolKey = this.cooldowns.buildPoolKey(providerId, poolId);

      if (poolKey === currentPoolKey) {
        skippedCandidates.push({
          providerId,
          modelId: rawModelId,
          source,
          reason: "same_pool",
          detail: "与当前已达上限订阅池相同",
        });
        return { ok: false };
      }
      if (input.visitedPools?.has(poolKey)) {
        skippedCandidates.push({
          providerId,
          modelId: rawModelId,
          source,
          reason: "visited_pool",
          detail: "此前已在本工单尝试过该订阅池（防乒乓回切）",
        });
        return { ok: false };
      }

      const providerInfo = providerMap.get(providerId);
      if (!providerInfo || !providerInfo.available) {
        skippedCandidates.push({
          providerId,
          modelId: rawModelId,
          source,
          reason: "provider_unavailable",
          detail: `CLI '${providerId}' 不可用`,
        });
        return { ok: false };
      }

      let resolvedModelId = rawModelId;
      if (Array.isArray(providerInfo.models) && providerInfo.models.length > 0) {
        const matched =
          providerInfo.models.find((m) => m.id === rawModelId) ??
          providerInfo.models.find(
            (m) => m.id.toLowerCase() === rawModelId.toLowerCase(),
          );
        if (!matched) {
          skippedCandidates.push({
            providerId,
            modelId: rawModelId,
            source,
            reason: "model_unavailable",
            detail: `${providerId} 当前可用列表不含 ${rawModelId}`,
          });
          return { ok: false };
        }
        resolvedModelId = matched.id;
      }

      const cooled =
        this.cooldowns.isPoolCooled(providerId, poolId) ??
        this.cooldowns.checkLiveUsageBuffer(
          providerId,
          poolId,
          input.usageSummary,
          input.policy.safetyBufferPercent,
          profile,
          resolvedModelId,
        );
      if (cooled) {
        skippedCandidates.push({
          providerId,
          modelId: resolvedModelId,
          source,
          reason: "pool_exhausted",
          detail: cooled.lastError || `订阅池 ${poolKey} 处于冷却期`,
        });
        return { ok: false };
      }

      const inferredTier: ModelCapabilityTier =
        tierOverride ?? inferModelCapabilityTier(resolvedModelId);

      if (checkCapabilityFloor && input.policy.strictCapabilityFloor) {
        if (primaryTier !== "free" && inferredTier === "free") {
          skippedCandidates.push({
            providerId,
            modelId: resolvedModelId,
            source,
            reason: "free_tier_blocked",
            detail: "严格能力保护拒绝将付费主力任务降级到 Free 档模型",
          });
          return { ok: false };
        }
        if (compareCapabilityTiers(inferredTier, requiredTier) < 0) {
          skippedCandidates.push({
            providerId,
            modelId: resolvedModelId,
            source,
            reason: "below_capability_floor",
            detail: `模型档位 (${inferredTier}) 低于当前任务底线 (${requiredTier})`,
          });
          return { ok: false };
        }
      }

      const safeTier: "t1" | "t2" | "t3" =
        inferredTier === "free" ? "t1" : inferredTier;

      const normalizedEffort = effort?.trim() || null;
      return {
        ok: true,
        providerId,
        modelId: resolvedModelId,
        ...(normalizedEffort ? { modelEffort: normalizedEffort } : {}),
        poolKey,
        modelTier: safeTier,
        source,
      };
    };

    const matchesSameCanonical = (
      profile: ProviderFailoverProfile,
      candidateModelId: string,
      allowVariantMatch: boolean,
    ): boolean => {
      if (!currentCanonical) return false;
      const candCanonical = profile.extractCanonicalModelId(candidateModelId);
      if (!candCanonical) return false;
      if (candCanonical === currentCanonical) return true;
      if (!allowVariantMatch) return false;
      return (
        stripModelVariantSuffix(candCanonical) === currentVariantBase &&
        inferModelCapabilityTier(candidateModelId) === primaryTier
      );
    };

    const succeedWith = (picked: {
      providerId: string;
      modelId: string;
      modelEffort?: string | null;
      poolKey: string;
      modelTier: "t1" | "t2" | "t3";
      source: FailoverCandidateSource;
    }): FailoverResolutionResult => {
      const mode = resolveModelSwitchMode({
        fromProviderId: input.currentProviderId,
        toProviderId: picked.providerId,
        toModelId: picked.modelId,
        profile: getProfile(picked.providerId),
      });
      return {
        switched: true,
        mode,
        source: picked.source,
        providerId: picked.providerId,
        modelId: picked.modelId,
        ...(picked.modelEffort ? { modelEffort: picked.modelEffort } : {}),
        modelTier: picked.modelTier,
        poolKey: picked.poolKey,
        requiredTier,
        skippedCandidates,
      };
    };

    // Stage P1: Same CLI, different unexhausted pool, identical canonical model
    if (input.policy.preferSameCli && currentCanonical) {
      const curProv = providerMap.get(input.currentProviderId);
      if (curProv?.available && Array.isArray(curProv.models)) {
        for (const allowVariant of [false, true]) {
          for (const m of curProv.models) {
            if (!matchesSameCanonical(currentProfile, m.id, allowVariant)) {
              continue;
            }
            const res = evaluateCandidate(
              curProv.id,
              m.id,
              "same_cli_same_model",
              false,
            );
            if (res.ok) return succeedWith(res);
          }
        }
      }
    }

    // Stage P2: Cross-CLI, available provider, unexhausted pool, identical canonical model
    if (input.policy.autoSameModelCrossProvider && currentCanonical) {
      for (const allowVariant of [false, true]) {
        for (const prov of input.providers) {
          if (prov.id === input.currentProviderId || !prov.available) continue;
          const profile = getProfile(prov.id);
          for (const m of prov.models ?? []) {
            if (!matchesSameCanonical(profile, m.id, allowVariant)) {
              continue;
            }
            const res = evaluateCandidate(
              prov.id,
              m.id,
              "cross_cli_same_model",
              false,
            );
            if (res.ok) return succeedWith(res);
          }
        }
      }
    }

    // Stage P3: User-configured explicit fallbacks (task-type specific first, then global)
    const normalizedRouting = normalizeTaskTypeRoutingConfig(input.taskRouting);
    const taskFallbacks = normalizedRouting[taskType]?.fallbacks ?? [];
    for (const fb of taskFallbacks) {
      const res = evaluateCandidate(
        fb.providerId,
        fb.modelId,
        "task_fallback",
        true,
        fb.tierOverride,
        fb.effort,
      );
      if (res.ok) return succeedWith(res);
    }

    for (const fb of input.policy.globalFallbacks) {
      const res = evaluateCandidate(
        fb.providerId,
        fb.modelId,
        "global_fallback",
        true,
        fb.tierOverride,
        fb.effort,
      );
      if (res.ok) return succeedWith(res);
    }

    // Terminal failure: build crisp human-readable explanation
    const exhaustedReasons = skippedCandidates
      .filter((c) => c.reason === "pool_exhausted" || c.reason === "visited_pool")
      .map((c) => `${c.providerId}/${c.modelId}`);
    const capabilityRejected = skippedCandidates
      .filter(
        (c) =>
          c.reason === "below_capability_floor" ||
          c.reason === "free_tier_blocked",
      )
      .map((c) => `${c.providerId}/${c.modelId} (${c.detail})`);

    const notes: string[] = [
      `订阅模型「${currentLabel}」已达到使用上限，无可用同款或达标备选模型，已自动停止以保护任务质量并保留现场工作区。`,
    ];
    if (exhaustedReasons.length > 0) {
      notes.push(`已耗尽/冷却的等效或备选模型：${exhaustedReasons.join("、")}。`);
    }
    if (capabilityRejected.length > 0) {
      notes.push(
        `已拦截弱模型/免费降级（当前任务底线 ${requiredTier.toUpperCase()}）：${capabilityRejected.join("；")}。`,
      );
    }
    if (taskFallbacks.length === 0 && input.policy.globalFallbacks.length === 0) {
      notes.push(
        "提示：默认仅在可用 CLI 间切换同款模型；如需跨模型接力，请在设置 →「模型与调度」配置显式备选模型链。",
      );
    }

    return {
      switched: false,
      stopReason: "no_qualified_candidate",
      requiredTier,
      skippedCandidates,
      userMessage: notes.join("\n"),
    };
  }
}
