import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  OrgGuardrailEventSchema,
  TokenEconomyModeSchema,
  isBotAckOnlyMessage,
  isBotMemberKind,
  resolveMemberRuntimePolicy,
  type BotReplyPolicy,
  type BotTurnOutcome,
  type MemberRuntimeTokenPolicy,
  type OrgGuardrailConfig,
  type OrgGuardrailEvent,
  type OrgMessageType,
} from "@gamestudio/protocol";
import { parseJson, stringifyJson } from "../services/json-helpers.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import { getOrgScopedTables } from "./org-scope.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

interface GuardrailEventRow {
  id: string;
  project_id: string;
  member_id: string | null;
  turn_id: string | null;
  thread_id: string | null;
  message_id: string | null;
  work_item_id: string | null;
  guardrail_code: string;
  severity: "info" | "warning" | "critical";
  summary: string;
  detail_json: string;
  created_at: number;
}

function mapEventRow(row: GuardrailEventRow): OrgGuardrailEvent {
  return OrgGuardrailEventSchema.parse({
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id ?? null,
    turnId: row.turn_id ?? null,
    threadId: row.thread_id ?? null,
    messageId: row.message_id ?? null,
    workItemId: row.work_item_id ?? null,
    guardrailCode: row.guardrail_code,
    severity: row.severity,
    summary: row.summary ?? "",
    detail: parseJson<Record<string, unknown>>(row.detail_json ?? "{}", {}),
    createdAt: row.created_at,
  });
}

export interface MessageGuardrailDecision {
  action: "allow" | "suppress_ack" | "hold_and_escalate";
  heldReason: string | null;
  detail?: Record<string, unknown>;
}

export interface PreTurnGuardrailDecision {
  allowed: boolean;
  heldReason: string | null;
  shouldEscalate: boolean;
  detail?: Record<string, unknown>;
}

/**
 * Server-enforced runaway guardrails for multi-bot organizations:
 * hop_limit, thread_bot_roundtrip_limit, rate_limit (hour/day), daily budget (tokens/USD/project),
 * consecutive empty turns auto-pause, ticket failure circuit breaker, ack suppression,
 * and guardrail audit event log.
 */
export class OrgGuardrailService {
  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgGraphService: OrgGraphService,
  ) {}

  getEffectiveConfig(projectId: string): OrgGuardrailConfig & {
    maxOrgDepth: number;
    maxBots: number;
    effectiveProjectDailyBudgetUsd: number | null;
    effectiveAllowR2CodeSummary: boolean;
  } {
    const studio = this.orgSettingsService.getOrgSettings();
    const limits = this.orgGraphService.getEffectiveProjectLimits(projectId);
    const studioDailyBudgetRow = this.db
      .prepare("SELECT daily_budget_usd FROM studio_settings WHERE id = 'default' LIMIT 1")
      .get() as { daily_budget_usd?: number | null } | undefined;
    const studioBudget =
      typeof studioDailyBudgetRow?.daily_budget_usd === "number" &&
      studioDailyBudgetRow.daily_budget_usd > 0
        ? studioDailyBudgetRow.daily_budget_usd
        : null;
    return {
      ...studio.guardrails,
      maxOrgDepth: limits.maxOrgDepth,
      maxBots: limits.maxBots,
      effectiveProjectDailyBudgetUsd: limits.dailyBudgetUsd ?? studioBudget,
      effectiveAllowR2CodeSummary: limits.allowR2CodeSummary,
    };
  }

  private getProjectTokenPolicy(projectId: string): MemberRuntimeTokenPolicy {
    if (getOrgScopedTables(projectId).isGlobal) {
      return resolveMemberRuntimePolicy(DEFAULT_MEMBER_RUNTIME_POLICY.mode);
    }
    const row = this.db
      .prepare(
        `SELECT token_economy_mode FROM project_org_configs WHERE project_id = ? LIMIT 1`,
      )
      .get(projectId) as { token_economy_mode?: string | null } | undefined;
    const mode = TokenEconomyModeSchema.catch(DEFAULT_MEMBER_RUNTIME_POLICY.mode).parse(
      row?.token_economy_mode ?? DEFAULT_MEMBER_RUNTIME_POLICY.mode,
    );
    return resolveMemberRuntimePolicy(mode);
  }

  private resolveDynamicGroupGuardrail(
    projectId: string,
    threadId: string,
    memberId?: string | null,
  ): PreTurnGuardrailDecision | null {
    const t = getOrgScopedTables(projectId);
    const row = this.db
      .prepare(
        `SELECT is_dynamic_group, group_status, group_max_messages, group_max_turns_per_member, mission_id
         FROM ${t.orgThreads}
         WHERE project_id = ? AND id = ?
         LIMIT 1`,
      )
      .get(projectId, threadId) as
      | {
          is_dynamic_group?: number;
          group_status?: string;
          group_max_messages?: number | null;
          group_max_turns_per_member?: number | null;
          mission_id?: string | null;
        }
      | undefined;
    if (!row || row.is_dynamic_group !== 1) return null;

    if (row.group_status !== "active") {
      return {
        allowed: false,
        heldReason: "dynamic_group_concluded",
        shouldEscalate: false,
        detail: {
          threadId,
          groupStatus: row.group_status ?? "concluded",
          missionId: row.mission_id ?? null,
        },
      };
    }

    const policy = this.getProjectTokenPolicy(projectId);
    const maxMessages =
      typeof row.group_max_messages === "number" && row.group_max_messages > 0
        ? row.group_max_messages
        : policy.maxGroupMessagesPerDynamicGroup;
    const msgCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM ${t.orgMessages}
           WHERE project_id = ? AND thread_id = ? AND msg_type <> 'system'`,
        )
        .get(projectId, threadId) as { cnt: number }
    ).cnt;
    if (msgCount >= maxMessages) {
      return {
        allowed: false,
        heldReason: "dynamic_group_message_cap",
        shouldEscalate: true,
        detail: {
          threadId,
          messageCount: msgCount,
          maxMessages,
          requiresDirectorClosure: true,
          missionId: row.mission_id ?? null,
        },
      };
    }

    if (memberId) {
      const maxTurnsPerMember =
        typeof row.group_max_turns_per_member === "number" && row.group_max_turns_per_member > 0
          ? row.group_max_turns_per_member
          : policy.maxGroupTurnsPerMember;
      const turnCount = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM ${t.botTurns}
             WHERE project_id = ? AND thread_id = ? AND member_id = ?
               AND status IN ('queued', 'running', 'completed')
               AND outcome <> 'no_reply'`,
          )
          .get(projectId, threadId, memberId) as { cnt: number }
      ).cnt;
      const memberMsgCount = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM ${t.orgMessages}
             WHERE project_id = ? AND thread_id = ? AND author_member_id = ?
               AND msg_type <> 'system'`,
          )
          .get(projectId, threadId, memberId) as { cnt: number }
      ).cnt;
      const memberTurns = Math.max(turnCount, memberMsgCount);
      if (memberTurns >= maxTurnsPerMember) {
        return {
          allowed: false,
          heldReason: "dynamic_group_turn_cap",
          shouldEscalate: false,
          detail: {
            threadId,
            memberId,
            memberTurns,
            maxTurnsPerMember,
            missionId: row.mission_id ?? null,
          },
        };
      }
    }

    return null;
  }

  getDailyUsageBreakdown(
    projectId: string,
    memberId?: string | null,
    now = Date.now(),
  ): {
    turns: number;
    tokens: number;
    cachedInputTokens: number;
    totalCostUsd: number;
    providerActualCostUsd: number;
    estimatedOnlyCostUsd: number;
  } {
    const t = getOrgScopedTables(projectId);
    const dayStart = startOfLocalDay(now);
    const params: unknown[] = [projectId, dayStart];
    let memberClause = "";
    if (memberId) {
      memberClause = "AND member_id = ?";
      params.push(memberId);
    }
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                COALESCE(SUM(CASE WHEN total_tokens > 0 THEN total_tokens ELSE input_tokens + output_tokens END), 0) AS tokens,
                COALESCE(SUM(cached_input_tokens), 0) AS cached_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
                COALESCE(SUM(CASE WHEN usage_source = 'provider_actual' THEN estimated_cost_usd ELSE 0 END), 0) AS actual_cost_usd,
                COALESCE(SUM(CASE WHEN usage_source <> 'provider_actual' THEN estimated_cost_usd ELSE 0 END), 0) AS estimated_cost_usd
         FROM ${t.botTurns}
         WHERE project_id = ? AND created_at >= ?
           ${memberClause}
           AND status NOT IN ('held', 'canceled')`,
      )
      .get(...params) as {
      cnt: number;
      tokens: number;
      cached_tokens: number;
      cost_usd: number;
      actual_cost_usd: number;
      estimated_cost_usd: number;
    };
    return {
      turns: row.cnt ?? 0,
      tokens: row.tokens ?? 0,
      cachedInputTokens: row.cached_tokens ?? 0,
      totalCostUsd: Number((row.cost_usd ?? 0).toFixed(6)),
      providerActualCostUsd: Number((row.actual_cost_usd ?? 0).toFixed(6)),
      estimatedOnlyCostUsd: Number((row.estimated_cost_usd ?? 0).toFixed(6)),
    };
  }

  recordEvent(input: {
    projectId: string;
    memberId?: string | null;
    turnId?: string | null;
    threadId?: string | null;
    messageId?: string | null;
    workItemId?: string | null;
    guardrailCode: string;
    severity?: "info" | "warning" | "critical";
    summary: string;
    detail?: Record<string, unknown>;
  }): OrgGuardrailEvent {
    const t = getOrgScopedTables(input.projectId);
    const id = newId("grde");
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO ${t.guardrailEvents} (
           id, project_id, member_id, turn_id, thread_id, message_id, work_item_id,
           guardrail_code, severity, summary, detail_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.memberId ?? null,
        input.turnId ?? null,
        input.threadId ?? null,
        input.messageId ?? null,
        input.workItemId ?? null,
        input.guardrailCode,
        input.severity ?? "warning",
        input.summary,
        stringifyJson(input.detail ?? {}),
        now,
      );
    const row = this.db
      .prepare(`SELECT * FROM ${t.guardrailEvents} WHERE id = ? LIMIT 1`)
      .get(id) as GuardrailEventRow;
    return mapEventRow(row);
  }

  listEvents(projectId: string, limit = 50): OrgGuardrailEvent[] {
    const t = getOrgScopedTables(projectId);
    const clamped = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM ${t.guardrailEvents}
         WHERE project_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(projectId, clamped) as GuardrailEventRow[];
    return rows.map(mapEventRow);
  }

  countConsecutiveBotMessagesInThread(projectId: string, threadId: string): number {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT om.msg_type, m.kind AS author_kind
         FROM ${t.orgMessages} om
         LEFT JOIN members m ON m.id = om.author_member_id
         WHERE om.project_id = ? AND om.thread_id = ?
         ORDER BY om.created_at DESC, om.rowid DESC
         LIMIT 60`,
      )
      .all(projectId, threadId) as Array<{ msg_type: string; author_kind: string | null }>;

    let streak = 0;
    for (const r of rows) {
      if (r.msg_type === "system") continue;
      if (r.author_kind === "human") break;
      if (isBotMemberKind(r.author_kind)) {
        streak += 1;
      }
    }
    return streak;
  }

  getLatestBotHopInThread(projectId: string, threadId: string): number {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT om.hop_count, om.msg_type, m.kind AS author_kind
         FROM ${t.orgMessages} om
         LEFT JOIN members m ON m.id = om.author_member_id
         WHERE om.project_id = ? AND om.thread_id = ?
         ORDER BY om.created_at DESC, om.rowid DESC
         LIMIT 20`,
      )
      .all(projectId, threadId) as Array<{
      hop_count: number;
      msg_type: string;
      author_kind: string | null;
    }>;
    for (const r of rows) {
      if (r.msg_type === "system") continue;
      if (r.author_kind === "human") return 0;
      if (isBotMemberKind(r.author_kind)) return r.hop_count ?? 0;
    }
    return 0;
  }

  checkMessageGuardrails(input: {
    projectId: string;
    threadId: string;
    senderKind: "human" | "bot" | "agent" | "pipeline";
    msgType: OrgMessageType;
    bodyMd: string;
    hopCount: number;
    replyPolicy?: BotReplyPolicy | null;
    threadKind?: string | null;
  }): MessageGuardrailDecision {
    if (!isBotMemberKind(input.senderKind)) {
      return { action: "allow", heldReason: null };
    }
    const cfg = this.getEffectiveConfig(input.projectId);

    // Ack-only courtesy suppression (exempt mandatory direct human replies & @mentions)
    if (
      input.replyPolicy !== "mandatory_reply" &&
      cfg.suppressBotAckOnlyMessages &&
      (input.msgType === "chat" ||
        input.msgType === "answer" ||
        input.msgType === "status" ||
        input.msgType === "report") &&
      isBotAckOnlyMessage(input.bodyMd)
    ) {
      return {
        action: "suppress_ack",
        heldReason: "ack_suppressed",
        detail: { msgType: input.msgType, textPreview: input.bodyMd.slice(0, 60) },
      };
    }

    // Never hold escalation / system messages so guardrails can always report up
    if (input.msgType === "escalation" || input.msgType === "system") {
      return { action: "allow", heldReason: null };
    }

    // Dynamic group hard guardrails (concluded / message cap)
    const dynDecision = this.resolveDynamicGroupGuardrail(input.projectId, input.threadId, null);
    if (dynDecision && !dynDecision.allowed) {
      return {
        action: "hold_and_escalate",
        heldReason: dynDecision.heldReason,
        detail: dynDecision.detail,
      };
    }

    if (input.hopCount > cfg.maxHopCount) {
      return {
        action: "hold_and_escalate",
        heldReason: "hop_limit",
        detail: { hopCount: input.hopCount, maxHopCount: cfg.maxHopCount },
      };
    }

    const consecutive = this.countConsecutiveBotMessagesInThread(input.projectId, input.threadId);
    if (consecutive >= cfg.maxConsecutiveBotMessagesInThread) {
      return {
        action: "hold_and_escalate",
        heldReason: "thread_bot_roundtrip_limit",
        detail: {
          consecutiveBotMessages: consecutive,
          maxConsecutiveBotMessagesInThread: cfg.maxConsecutiveBotMessagesInThread,
        },
      };
    }

    return { action: "allow", heldReason: null };
  }

  private resolveProjectPauseState(
    projectId: string,
    memberId: string,
  ): {
    isPaused: boolean;
    pausedReason: string | null;
    source: "project_runtime_state" | "legacy_bot_profile" | "default";
  } {
    const t = getOrgScopedTables(projectId);
    const scoped = this.db
      .prepare(
        `SELECT is_paused, paused_reason
         FROM ${t.memberRuntimeState}
         WHERE project_id = ? AND member_id = ?
         LIMIT 1`,
      )
      .get(projectId, memberId) as
      | { is_paused: number; paused_reason: string | null }
      | undefined;

    if (scoped) {
      return {
        isPaused: scoped.is_paused === 1,
        pausedReason: scoped.is_paused === 1 ? (scoped.paused_reason ?? null) : null,
        source: "project_runtime_state",
      };
    }

    const legacy = this.db
      .prepare(
        `SELECT is_paused, paused_reason
         FROM bot_profiles
         WHERE member_id = ?
         LIMIT 1`,
      )
      .get(memberId) as
      | { is_paused: number; paused_reason: string | null }
      | undefined;

    if (legacy) {
      return {
        isPaused: legacy.is_paused === 1,
        pausedReason: legacy.is_paused === 1 ? (legacy.paused_reason ?? null) : null,
        source: "legacy_bot_profile",
      };
    }

    return {
      isPaused: false,
      pausedReason: null,
      source: "default",
    };
  }

  checkPreTurnGuardrails(input: {
    projectId: string;
    memberId: string;
    hopCount: number;
    threadId?: string | null;
    isDirector: boolean;
    now?: number;
  }): PreTurnGuardrailDecision {
    const now = input.now ?? Date.now();
    const cfg = this.getEffectiveConfig(input.projectId);

    // 1. Multi-bot feature flag rollback guard
    if (!this.orgSettingsService.isFeatureEnabled("org_multi_bot_v1") && !input.isDirector) {
      return {
        allowed: false,
        heldReason: "multi_bot_disabled",
        shouldEscalate: false,
      };
    }

    // 2. Bot paused guard (per-project runtime state with legacy bot_profiles fallback)
    const pauseState = this.resolveProjectPauseState(input.projectId, input.memberId);
    if (pauseState.isPaused) {
      return {
        allowed: false,
        heldReason: "bot_paused",
        shouldEscalate: false,
        detail: { pausedReason: pauseState.pausedReason, scope: pauseState.source },
      };
    }
    const profile = this.memberProfileService.getBotProfile(input.memberId);

    // 3. Dynamic group hard guardrails (concluded / message cap / per-member turn cap)
    if (input.threadId) {
      const dynDecision = this.resolveDynamicGroupGuardrail(
        input.projectId,
        input.threadId,
        input.memberId,
      );
      if (dynDecision) {
        return dynDecision;
      }
    }

    // 4. Hop limit (default maxHopCount=4 -> 5th hop triggers held(hop_limit))
    if (input.hopCount > cfg.maxHopCount) {
      return {
        allowed: false,
        heldReason: "hop_limit",
        shouldEscalate: true,
        detail: { hopCount: input.hopCount, maxHopCount: cfg.maxHopCount },
      };
    }

    // 5. Thread consecutive bot messages roundtrip limit (unified >= boundary with checkMessageGuardrails)
    if (input.threadId) {
      const consecutive = this.countConsecutiveBotMessagesInThread(input.projectId, input.threadId);
      if (consecutive >= cfg.maxConsecutiveBotMessagesInThread) {
        return {
          allowed: false,
          heldReason: "thread_bot_roundtrip_limit",
          shouldEscalate: true,
          detail: {
            consecutiveBotMessages: consecutive,
            maxConsecutiveBotMessagesInThread: cfg.maxConsecutiveBotMessagesInThread,
          },
        };
      }
    }

    const t = getOrgScopedTables(input.projectId);
    // 5. Hourly & daily per-bot turn rate limits (per-project budget_override_json wins over persona budget)
    const pmBudgetRow = this.db
      .prepare(
        `SELECT budget_override_json FROM ${t.projectMembers}
         WHERE project_id = ? AND member_id = ?
         LIMIT 1`,
      )
      .get(input.projectId, input.memberId) as { budget_override_json?: string | null } | undefined;
    const projBudgetOverride = parseJson<Record<string, unknown>>(
      pmBudgetRow?.budget_override_json ?? "{}",
      {},
    );
    const budget = {
      ...((profile?.budget ?? {}) as Record<string, unknown>),
      ...projBudgetOverride,
    };
    const hourlyLimit =
      typeof budget.hourlyTurns === "number" && budget.hourlyTurns > 0
        ? budget.hourlyTurns
        : cfg.maxTurnsPerBotPerHour;
    const dailyLimit =
      typeof budget.dailyTurns === "number" && budget.dailyTurns > 0
        ? budget.dailyTurns
        : cfg.maxTurnsPerBotPerDay;

    const hourAgo = now - 3_600_000;
    const dayStart = startOfLocalDay(now);

    const hourCnt = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM ${t.botTurns}
           WHERE project_id = ? AND member_id = ? AND created_at >= ?
             AND status NOT IN ('held', 'canceled')`,
        )
        .get(input.projectId, input.memberId, hourAgo) as { cnt: number }
    ).cnt;
    if (hourCnt >= hourlyLimit) {
      return {
        allowed: false,
        heldReason: "rate_limit_hour",
        shouldEscalate: false,
        detail: { hourTurns: hourCnt, hourlyLimit },
      };
    }

    const dayUsage = this.getDailyUsageBreakdown(input.projectId, input.memberId, now);
    if (dayUsage.turns >= dailyLimit) {
      return {
        allowed: false,
        heldReason: "rate_limit_day",
        shouldEscalate: false,
        detail: { dayTurns: dayUsage.turns, dailyLimit },
      };
    }

    // 6. Token & USD budgets (per-bot + project-wide, including provider_actual metered cost)
    const botTokenLimit =
      typeof budget.dailyTokens === "number" && budget.dailyTokens >= 0
        ? budget.dailyTokens
        : cfg.defaultBotDailyTokens;
    if (botTokenLimit > 0 && dayUsage.tokens >= botTokenLimit) {
      return {
        allowed: false,
        heldReason: "budget_exceeded",
        shouldEscalate: true,
        detail: {
          kind: "bot_daily_tokens",
          used: dayUsage.tokens,
          limit: botTokenLimit,
          cachedInputTokens: dayUsage.cachedInputTokens,
        },
      };
    }

    const botUsdLimit =
      typeof budget.dailyUsd === "number" && budget.dailyUsd >= 0
        ? budget.dailyUsd
        : cfg.defaultBotDailyUsd;
    if (botUsdLimit > 0 && dayUsage.totalCostUsd >= botUsdLimit) {
      return {
        allowed: false,
        heldReason: "budget_exceeded",
        shouldEscalate: true,
        detail: {
          kind: "bot_daily_usd",
          used: dayUsage.totalCostUsd,
          limit: botUsdLimit,
          providerActualCostUsd: dayUsage.providerActualCostUsd,
          estimatedOnlyCostUsd: dayUsage.estimatedOnlyCostUsd,
        },
      };
    }

    if (cfg.effectiveProjectDailyBudgetUsd && cfg.effectiveProjectDailyBudgetUsd > 0) {
      const projBotUsage = this.getDailyUsageBreakdown(input.projectId, null, now);
      const projWorkerUsd = t.isGlobal
        ? 0
        : (
            this.db
              .prepare(
                `SELECT COALESCE(SUM(cost_usd), 0) AS cost_usd
                 FROM orca_worker_jobs
                 WHERE project_id = ? AND updated_at >= ?`,
              )
              .get(input.projectId, dayStart) as { cost_usd: number }
          ).cost_usd;
      const combined = projBotUsage.totalCostUsd + projWorkerUsd;
      if (combined >= cfg.effectiveProjectDailyBudgetUsd) {
        return {
          allowed: false,
          heldReason: "budget_exceeded",
          shouldEscalate: true,
          detail: {
            kind: "project_daily_usd",
            used: Number(combined.toFixed(4)),
            limit: cfg.effectiveProjectDailyBudgetUsd,
            providerActualCostUsd: projBotUsage.providerActualCostUsd,
            estimatedOnlyCostUsd: projBotUsage.estimatedOnlyCostUsd,
            workerCostUsd: Number(projWorkerUsd.toFixed(6)),
          },
        };
      }
    }

    return { allowed: true, heldReason: null, shouldEscalate: false };
  }

  checkTicketFailureCircuitBreaker(
    projectId: string,
    itemId: string,
  ): { tripped: boolean; count: number; threshold: number; fingerprint: string | null } {
    const cfg = this.getEffectiveConfig(projectId);
    const threshold = cfg.ticketFailureCircuitBreakerThreshold;

    const rows = this.db
      .prepare(
        `SELECT t.id, t.latest_report_json, t.retained_reason
         FROM scheduling_tickets t
         WHERE t.project_id = ?
           AND t.status IN ('failed', 'blocked')
           AND (t.item_id = ? OR EXISTS (
             SELECT 1 FROM work_item_links l
             WHERE l.item_id = ? AND l.kind = 'ticket' AND l.ref = t.id
           ))
         ORDER BY t.updated_at DESC`,
      )
      .all(projectId, itemId, itemId) as Array<{
      id: string;
      latest_report_json: string | null;
      retained_reason: string | null;
    }>;

    const counts = new Map<string, number>();
    let topFp: string | null = null;
    let topCount = 0;

    for (const r of rows) {
      const report = r.latest_report_json
        ? parseJson<{ summary?: string }>(r.latest_report_json, {})
        : {};
      const raw = (report.summary || r.retained_reason || "unknown_failure")
        .trim()
        .toLowerCase()
        .replace(/\d+/g, "#")
        .replace(/\s+/g, " ")
        .slice(0, 120);
      const next = (counts.get(raw) ?? 0) + 1;
      counts.set(raw, next);
      if (next > topCount) {
        topCount = next;
        topFp = raw;
      }
    }

    return {
      tripped: topCount >= threshold,
      count: topCount,
      threshold,
      fingerprint: topFp,
    };
  }

  recordTurnCompletionAndCheckEmptyStreak(
    projectId: string,
    memberId: string,
    outcome: BotTurnOutcome,
  ): { autoPaused: boolean; streak: number } {
    const t = getOrgScopedTables(projectId);
    const now = Date.now();
    const cfg = this.getEffectiveConfig(projectId);
    if (outcome === "acted" || outcome === "no_reply") {
      this.db
        .prepare(
          `INSERT INTO ${t.memberRuntimeState} (
             project_id, member_id, is_paused, paused_reason,
             consecutive_empty_turns, last_turn_at, updated_at
           ) VALUES (?, ?, 0, NULL, 0, ?, ?)
           ON CONFLICT(project_id, member_id) DO UPDATE SET
             consecutive_empty_turns = 0,
             last_turn_at = excluded.last_turn_at,
             updated_at = excluded.updated_at`,
        )
        .run(projectId, memberId, now, now);
      return { autoPaused: false, streak: 0 };
    }

    if (outcome === "empty_turn") {
      return this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO ${t.memberRuntimeState} (
               project_id, member_id, is_paused, paused_reason,
               consecutive_empty_turns, last_turn_at, updated_at
             ) VALUES (?, ?, 0, NULL, 1, ?, ?)
             ON CONFLICT(project_id, member_id) DO UPDATE SET
               consecutive_empty_turns = ${t.memberRuntimeState}.consecutive_empty_turns + 1,
               last_turn_at = excluded.last_turn_at,
               updated_at = excluded.updated_at`,
          )
          .run(projectId, memberId, now, now);
        const row = this.db
          .prepare(
            `SELECT consecutive_empty_turns
             FROM ${t.memberRuntimeState}
             WHERE project_id = ? AND member_id = ?
             LIMIT 1`,
          )
          .get(projectId, memberId) as { consecutive_empty_turns: number } | undefined;
        const streak = row?.consecutive_empty_turns ?? 1;
        if (streak >= cfg.maxConsecutiveEmptyTurns) {
          this.db
            .prepare(
              `UPDATE ${t.memberRuntimeState}
               SET is_paused = 1,
                   paused_reason = 'consecutive_empty_turns',
                   updated_at = ?
               WHERE project_id = ? AND member_id = ?`,
            )
            .run(now, projectId, memberId);
          this.recordEvent({
            projectId,
            memberId,
            guardrailCode: "consecutive_empty_turns",
            severity: "critical",
            summary: `连续 ${streak} 个空回合，已自动暂停该 Bot`,
            detail: {
              streak,
              threshold: cfg.maxConsecutiveEmptyTurns,
              scope: "project_runtime_state",
            },
          });
          return { autoPaused: true, streak };
        }
        return { autoPaused: false, streak };
      })();
    }

    this.db
      .prepare(
        `INSERT INTO ${t.memberRuntimeState} (
           project_id, member_id, is_paused, paused_reason,
           consecutive_empty_turns, last_turn_at, updated_at
         ) VALUES (?, ?, 0, NULL, 0, ?, ?)
         ON CONFLICT(project_id, member_id) DO UPDATE SET
           last_turn_at = excluded.last_turn_at,
           updated_at = excluded.updated_at`,
      )
      .run(projectId, memberId, now, now);
    return { autoPaused: false, streak: 0 };
  }
}
