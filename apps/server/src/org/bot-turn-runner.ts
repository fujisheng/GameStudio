import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  BotTurnSchema,
  DEFAULT_ORG_GUARDRAIL_CONFIG,
  OrgProjectCostSummarySchema,
  isBotMemberKind,
  isNoReplyResponse,
  type BotTurn,
  type BotTurnActionRecord,
  type BotTurnContextRef,
  type BotTurnOutcome,
  type BotTurnTriggerKind,
  type OrgItemCostAttribution,
  type OrgMemberCostAttribution,
  type OrgProjectCostSummary,
  type ReadScopeTier,
} from "@gamestudio/protocol";
import { EffectLaterError } from "../scheduling/effects-queue.js";
import {
  BOT_SANDBOX_POLICY,
  type AgentRuntimeDriver,
} from "../scheduling/runtime-driver.js";
import type { SchedulingMcpGateway } from "../scheduling/scheduling-mcp-gateway.js";
import { ServiceError, parseJson, stringifyJson } from "../services/json-helpers.js";
import type { GsorgToolExecutor } from "./gsorg-tool-executor.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberReadContextGateway } from "./member-read-context-gateway.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgGuardrailService } from "./org-guardrail-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import type { WorkItemService } from "./work-item-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

// ==================== BotDriver Abstraction ====================

export interface BotDriverTurnRequest {
  turnId: string;
  projectId: string;
  memberId: string;
  prompt: string;
  providerId: string | null;
  modelId: string | null;
  modelEffort: string | null;
  readScopeTier: ReadScopeTier;
  mcpToken: string;
  mcpHttpUrl: string | null;
  callTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  signal?: AbortSignal;
}

export interface BotDriverTurnResult {
  outputText: string;
  driverName: string;
  providerId?: string | null;
  modelId?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
}

export interface BotDriver {
  readonly driverName: string;
  executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult>;
}

/**
 * Lazy, on-demand ACP BotDriver.
 * Never probes CLIs on startup (avoids opencode popups); resolves cached provider/model only
 * when an actual bot turn executes.
 */
export class AcpBotDriver implements BotDriver {
  readonly driverName = "acp-bot";

  constructor(
    private readonly runtimeDriver: AgentRuntimeDriver,
    private readonly resolveDefaultRuntime: () => {
      providerId: string;
      modelId: string | null;
      modelEffort: string | null;
    },
  ) {}

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    const defaults = this.resolveDefaultRuntime();
    const cached = this.runtimeDriver.getCachedProviders?.() ?? null;
    const desiredProvider = req.providerId?.trim() || defaults.providerId;
    const providerId =
      cached && cached.length > 0 && !cached.some((p) => p.id === desiredProvider && p.available)
        ? cached.find((p) => p.available)?.id ?? desiredProvider
        : desiredProvider;
    const modelId = req.modelId?.trim() || defaults.modelId || null;
    const modelEffort = req.modelEffort?.trim() || defaults.modelEffort || null;

    const baseTemp = process.env.TMPDIR?.trim() || os.tmpdir();
    const scratchDir = fs.mkdtempSync(path.join(baseTemp, "gs-bot-turn-"));
    let sessionId: string | null = null;
    try {
      const handle = await this.runtimeDriver.startSession({
        projectId: req.projectId,
        role: "bot",
        providerId,
        modelId,
        modelEffort,
        cwd: scratchDir,
        initialPrompt: req.prompt,
        sandboxPolicy: BOT_SANDBOX_POLICY,
        mcpToken: req.mcpToken,
        mcpHttpUrl: req.mcpHttpUrl ?? undefined,
      });
      sessionId = handle.sessionId;
      const estimatedIn = Math.max(1, Math.ceil(req.prompt.length / 4));
      const estimatedOut = Math.max(0, Math.ceil((handle.text ?? "").length / 4));
      return {
        outputText: handle.text ?? "",
        driverName: this.driverName,
        providerId: handle.providerId,
        modelId: handle.modelId ?? modelId,
        inputTokens: estimatedIn,
        outputTokens: estimatedOut,
        totalTokens: estimatedIn + estimatedOut,
        estimatedCostUsd: Number(((estimatedIn + estimatedOut) * 0.000001).toFixed(6)),
      };
    } finally {
      if (sessionId) {
        await this.runtimeDriver.stopSession(sessionId).catch(() => {});
      }
      fs.rmSync(scratchDir, { recursive: true, force: true });
    }
  }
}

// ==================== Independent BotTurnPool ====================

/**
 * Dedicated concurrency gate for bot coordination turns.
 * NEVER interacts with or occupies `WorkerSlots` (eliminates parent-waits-on-child deadlock).
 */
export class BotTurnPool {
  private readonly activeMembers = new Set<string>();
  private readonly activeByProject = new Map<string, number>();
  private studioActive = 0;

  constructor(
    private readonly getLimits: (projectId: string) => {
      projectConcurrency: number;
      studioConcurrency: number;
    },
  ) {}

  getStatus(projectId?: string): {
    studioActive: number;
    studioMax: number;
    projectActive: number;
    projectMax: number;
    activeMemberIds: string[];
  } {
    const limits = this.getLimits(projectId ?? "");
    return {
      studioActive: this.studioActive,
      studioMax:
        Number.isFinite(limits?.studioConcurrency) && limits.studioConcurrency > 0
          ? limits.studioConcurrency
          : DEFAULT_ORG_GUARDRAIL_CONFIG.botPoolStudioConcurrency,
      projectActive: projectId ? this.activeByProject.get(projectId) ?? 0 : 0,
      projectMax:
        Number.isFinite(limits?.projectConcurrency) && limits.projectConcurrency > 0
          ? limits.projectConcurrency
          : DEFAULT_ORG_GUARDRAIL_CONFIG.botPoolProjectConcurrency,
      activeMemberIds: Array.from(this.activeMembers),
    };
  }

  tryAcquire(projectId: string, memberId: string): boolean {
    if (this.activeMembers.has(memberId)) return false;
    const limits = this.getLimits(projectId);
    const projActive = this.activeByProject.get(projectId) ?? 0;
    if (this.studioActive >= limits.studioConcurrency) return false;
    if (projActive >= limits.projectConcurrency) return false;

    this.activeMembers.add(memberId);
    this.activeByProject.set(projectId, projActive + 1);
    this.studioActive += 1;
    return true;
  }

  release(projectId: string, memberId: string): void {
    if (!this.activeMembers.delete(memberId)) return;
    const cur = this.activeByProject.get(projectId) ?? 1;
    if (cur <= 1) this.activeByProject.delete(projectId);
    else this.activeByProject.set(projectId, cur - 1);
    this.studioActive = Math.max(0, this.studioActive - 1);
  }
}

// ==================== BotTurnRunner ====================

interface BotTurnRow {
  id: string;
  project_id: string;
  member_id: string;
  trigger_kind: BotTurnTriggerKind;
  trigger_message_id: string | null;
  trigger_delivery_id: string | null;
  trigger_item_id: string | null;
  trigger_ticket_id: string | null;
  thread_id: string | null;
  on_behalf_of_member_id: string | null;
  on_behalf_of_user_id: string | null;
  idempotency_key: string | null;
  hop_count: number;
  status: BotTurn["status"];
  outcome: BotTurnOutcome;
  held_reason: string | null;
  provider_id: string | null;
  model_id: string | null;
  model_effort: string | null;
  driver_name: string | null;
  read_scope_tier: ReadScopeTier;
  input_snapshot_json: string;
  context_refs_json: string;
  actions_json: string;
  output_text: string;
  error_message: string | null;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  tool_call_count: number;
  duration_ms: number;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
  updated_at: number;
  member_display_name?: string | null;
  behalf_display_name?: string | null;
}

function mapBotTurnRow(row: BotTurnRow): BotTurn {
  return BotTurnSchema.parse({
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id,
    memberDisplayName: row.member_display_name ?? undefined,
    triggerKind: row.trigger_kind,
    triggerMessageId: row.trigger_message_id ?? null,
    triggerDeliveryId: row.trigger_delivery_id ?? null,
    triggerItemId: row.trigger_item_id ?? null,
    triggerTicketId: row.trigger_ticket_id ?? null,
    threadId: row.thread_id ?? null,
    onBehalfOfMemberId: row.on_behalf_of_member_id ?? null,
    onBehalfOfDisplayName: row.behalf_display_name ?? undefined,
    onBehalfOfUserId: row.on_behalf_of_user_id ?? null,
    idempotencyKey: row.idempotency_key ?? null,
    hopCount: row.hop_count ?? 0,
    status: row.status,
    outcome: row.outcome,
    heldReason: row.held_reason ?? null,
    providerId: row.provider_id ?? null,
    modelId: row.model_id ?? null,
    modelEffort: row.model_effort ?? null,
    driverName: row.driver_name ?? null,
    readScopeTier: row.read_scope_tier ?? "R0",
    inputSnapshot: parseJson<Record<string, unknown>>(row.input_snapshot_json ?? "{}", {}),
    contextRefs: parseJson<BotTurnContextRef[]>(row.context_refs_json ?? "[]", []),
    actions: parseJson<BotTurnActionRecord[]>(row.actions_json ?? "[]", []),
    outputText: row.output_text ?? "",
    errorMessage: row.error_message ?? null,
    inputTokens: row.input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    totalTokens: row.total_tokens ?? 0,
    estimatedCostUsd: row.estimated_cost_usd ?? 0,
    toolCallCount: row.tool_call_count ?? 0,
    durationMs: row.duration_ms ?? 0,
    startedAt: row.started_at ?? null,
    endedAt: row.ended_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export interface BotProjectRuntimeState {
  projectId: string;
  memberId: string;
  isPaused: boolean;
  pausedReason: string | null;
  consecutiveEmptyTurns: number;
  lastTurnAt: number | null;
  updatedAt: number;
  source: "project_runtime_state" | "legacy_bot_profile" | "default";
}

export interface ScheduleBotTurnInput {
  projectId: string;
  memberId: string;
  triggerKind: BotTurnTriggerKind;
  triggerMessageId?: string | null;
  triggerDeliveryId?: string | null;
  triggerItemId?: string | null;
  triggerTicketId?: string | null;
  threadId?: string | null;
  onBehalfOfMemberId?: string | null;
  onBehalfOfUserId?: string | null;
  hopCount?: number;
  idempotencyKey?: string | null;
  manualPrompt?: string | null;
}

export interface BotTurnRunnerOptions {
  enqueueBotTurnEffect: (turnId: string, projectId: string, memberId: string) => void;
  kickEffects: () => void;
  onTurnUpdated?: (turn: BotTurn) => void;
  onMemberUpdated?: (projectId: string, memberId: string) => void;
  resolveBotModelTarget?: (input: {
    preferredProviderId: string | null;
    preferredModelId: string | null;
    preferredEffort: string | null;
  }) => Promise<
    | {
        ok: true;
        providerId: string;
        modelId: string | null;
        modelEffort: string | null;
        fallbackUsed?: boolean;
        reason?: string;
      }
    | { ok: false; heldReason: string; detail: string }
  >;
}

export class BotTurnRunner {
  readonly pool: BotTurnPool;
  private readonly activeRecorders = new Map<
    string,
    {
      recordAction: (r: BotTurnActionRecord) => void;
      recordRef: (kind: string, id: string, label?: string) => void;
      nextCallIndex: () => number;
    }
  >();

  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgGraphService: OrgGraphService,
    private readonly orgGuardrailService: OrgGuardrailService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly readGateway: MemberReadContextGateway,
    private readonly gsorgExecutor: GsorgToolExecutor,
    private readonly workItemService: WorkItemService,
    private readonly mcpGateway: SchedulingMcpGateway,
    private readonly botDriver: BotDriver,
    private readonly options: BotTurnRunnerOptions,
  ) {
    this.pool = new BotTurnPool(() => {
      const cfg = this.orgSettingsService.getOrgSettings().guardrails;
      return {
        projectConcurrency: cfg.botPoolProjectConcurrency,
        studioConcurrency: cfg.botPoolStudioConcurrency,
      };
    });
  }

  private getTurnRow(turnId: string): BotTurnRow | undefined {
    return this.db
      .prepare(
        `SELECT bt.*,
                m.display_name AS member_display_name,
                bm.display_name AS behalf_display_name
         FROM bot_turns bt
         LEFT JOIN members m ON m.id = bt.member_id
         LEFT JOIN members bm ON bm.id = bt.on_behalf_of_member_id
         WHERE bt.id = ?
         LIMIT 1`,
      )
      .get(turnId) as BotTurnRow | undefined;
  }

  getTurnDetail(projectId: string, turnId: string): BotTurn | null {
    const row = this.getTurnRow(turnId);
    if (!row || row.project_id !== projectId) return null;
    return mapBotTurnRow(row);
  }

  listProjectTurns(projectId: string, limit = 50): BotTurn[] {
    const rows = this.db
      .prepare(
        `SELECT bt.*,
                m.display_name AS member_display_name,
                bm.display_name AS behalf_display_name
         FROM bot_turns bt
         LEFT JOIN members m ON m.id = bt.member_id
         LEFT JOIN members bm ON bm.id = bt.on_behalf_of_member_id
         WHERE bt.project_id = ?
         ORDER BY bt.created_at DESC
         LIMIT ?`,
      )
      .all(projectId, Math.min(200, Math.max(1, limit))) as BotTurnRow[];
    return rows.map(mapBotTurnRow);
  }

  listMemberTurns(projectId: string, memberId: string, limit = 50): BotTurn[] {
    const rows = this.db
      .prepare(
        `SELECT bt.*,
                m.display_name AS member_display_name,
                bm.display_name AS behalf_display_name
         FROM bot_turns bt
         LEFT JOIN members m ON m.id = bt.member_id
         LEFT JOIN members bm ON bm.id = bt.on_behalf_of_member_id
         WHERE bt.project_id = ? AND bt.member_id = ?
         ORDER BY bt.created_at DESC
         LIMIT ?`,
      )
      .all(projectId, memberId, Math.min(200, Math.max(1, limit))) as BotTurnRow[];
    return rows.map(mapBotTurnRow);
  }

  getBotProjectRuntimeState(
    projectId: string,
    memberId: string,
  ): BotProjectRuntimeState {
    const scoped = this.db
      .prepare(
        `SELECT project_id, member_id, is_paused, paused_reason,
                consecutive_empty_turns, last_turn_at, updated_at
         FROM member_project_runtime_state
         WHERE project_id = ? AND member_id = ?
         LIMIT 1`,
      )
      .get(projectId, memberId) as
      | {
          project_id: string;
          member_id: string;
          is_paused: number;
          paused_reason: string | null;
          consecutive_empty_turns: number;
          last_turn_at: number | null;
          updated_at: number;
        }
      | undefined;

    if (scoped) {
      return {
        projectId: scoped.project_id,
        memberId: scoped.member_id,
        isPaused: scoped.is_paused === 1,
        pausedReason: scoped.paused_reason ?? null,
        consecutiveEmptyTurns: scoped.consecutive_empty_turns ?? 0,
        lastTurnAt: scoped.last_turn_at ?? null,
        updatedAt: scoped.updated_at ?? 0,
        source: "project_runtime_state",
      };
    }

    const legacy = this.db
      .prepare(
        `SELECT is_paused, paused_reason, consecutive_empty_turns, last_turn_at, updated_at
         FROM bot_profiles
         WHERE member_id = ?
         LIMIT 1`,
      )
      .get(memberId) as
      | {
          is_paused: number;
          paused_reason: string | null;
          consecutive_empty_turns: number;
          last_turn_at: number | null;
          updated_at: number;
        }
      | undefined;

    if (legacy) {
      return {
        projectId,
        memberId,
        isPaused: legacy.is_paused === 1,
        pausedReason: legacy.paused_reason ?? null,
        consecutiveEmptyTurns: legacy.consecutive_empty_turns ?? 0,
        lastTurnAt: legacy.last_turn_at ?? null,
        updatedAt: legacy.updated_at ?? 0,
        source: "legacy_bot_profile",
      };
    }

    return {
      projectId,
      memberId,
      isPaused: false,
      pausedReason: null,
      consecutiveEmptyTurns: 0,
      lastTurnAt: null,
      updatedAt: 0,
      source: "default",
    };
  }

  setBotPaused(
    projectId: string,
    memberId: string,
    paused: boolean,
    reason?: string | null,
  ): BotProjectRuntimeState {
    const now = Date.now();
    const effectiveReason = paused ? reason?.trim() || "manual_pause" : null;

    this.db.transaction(() => {
      this.memberProfileService.ensureBotProfileForMember(memberId);

      if (!paused) {
        const legacy = this.db
          .prepare(
            `SELECT is_paused, paused_reason, consecutive_empty_turns, last_turn_at
             FROM bot_profiles
             WHERE member_id = ?
             LIMIT 1`,
          )
          .get(memberId) as
          | {
              is_paused: number;
              paused_reason: string | null;
              consecutive_empty_turns: number;
              last_turn_at: number | null;
            }
          | undefined;

        if (legacy && legacy.is_paused === 1) {
          // Preserve legacy global pause for all sibling projects before clearing bot_profiles
          const siblingProjects = this.db
            .prepare(
              `SELECT project_id FROM project_members
               WHERE member_id = ? AND project_id <> ?`,
            )
            .all(memberId, projectId) as Array<{ project_id: string }>;

          const backfillStmt = this.db.prepare(
            `INSERT OR IGNORE INTO member_project_runtime_state (
               project_id, member_id, is_paused, paused_reason,
               consecutive_empty_turns, last_turn_at, updated_at
             ) VALUES (?, ?, 1, ?, ?, ?, ?)`,
          );
          for (const sibling of siblingProjects) {
            backfillStmt.run(
              sibling.project_id,
              memberId,
              legacy.paused_reason ?? "legacy_global",
              legacy.consecutive_empty_turns ?? 0,
              legacy.last_turn_at ?? null,
              now,
            );
          }

          this.db
            .prepare(
              `UPDATE bot_profiles
               SET is_paused = 0,
                   paused_reason = NULL,
                   consecutive_empty_turns = 0,
                   updated_at = ?
               WHERE member_id = ?`,
            )
            .run(now, memberId);
        }
      }

      this.db
        .prepare(
          `INSERT INTO member_project_runtime_state (
             project_id, member_id, is_paused, paused_reason,
             consecutive_empty_turns, last_turn_at, updated_at
           ) VALUES (?, ?, ?, ?, 0, NULL, ?)
           ON CONFLICT(project_id, member_id) DO UPDATE SET
             is_paused = excluded.is_paused,
             paused_reason = excluded.paused_reason,
             consecutive_empty_turns = CASE WHEN excluded.is_paused = 0 THEN 0 ELSE member_project_runtime_state.consecutive_empty_turns END,
             updated_at = excluded.updated_at`,
        )
        .run(projectId, memberId, paused ? 1 : 0, effectiveReason, now);
    })();

    this.options.onMemberUpdated?.(projectId, memberId);
    return this.getBotProjectRuntimeState(projectId, memberId);
  }

  recordTurnCompletionAndCheckEmptyStreak(
    projectId: string,
    memberId: string,
    outcome: BotTurnOutcome,
    now = Date.now(),
  ): { autoPaused: boolean; streak: number } {
    const cfg = this.orgGuardrailService.getEffectiveConfig(projectId);

    if (outcome === "acted" || outcome === "no_reply") {
      this.db
        .prepare(
          `INSERT INTO member_project_runtime_state (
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
      this.db
        .prepare(
          `INSERT INTO member_project_runtime_state (
             project_id, member_id, is_paused, paused_reason,
             consecutive_empty_turns, last_turn_at, updated_at
           ) VALUES (?, ?, 0, NULL, 1, ?, ?)
           ON CONFLICT(project_id, member_id) DO UPDATE SET
             consecutive_empty_turns = member_project_runtime_state.consecutive_empty_turns + 1,
             last_turn_at = excluded.last_turn_at,
             updated_at = excluded.updated_at`,
        )
        .run(projectId, memberId, now, now);

      const row = this.db
        .prepare(
          `SELECT consecutive_empty_turns
           FROM member_project_runtime_state
           WHERE project_id = ? AND member_id = ?
           LIMIT 1`,
        )
        .get(projectId, memberId) as { consecutive_empty_turns: number } | undefined;
      const streak = row?.consecutive_empty_turns ?? 1;

      if (streak >= cfg.maxConsecutiveEmptyTurns) {
        this.db
          .prepare(
            `UPDATE member_project_runtime_state
             SET is_paused = 1,
                 paused_reason = 'consecutive_empty_turns',
                 updated_at = ?
             WHERE project_id = ? AND member_id = ?`,
          )
          .run(now, projectId, memberId);
        this.orgGuardrailService.recordEvent({
          projectId,
          memberId,
          guardrailCode: "consecutive_empty_turns",
          severity: "critical",
          summary: `连续 ${streak} 个空回合，已自动暂停该 Bot`,
          detail: { streak, threshold: cfg.maxConsecutiveEmptyTurns, scope: "project_runtime_state" },
        });
        return { autoPaused: true, streak };
      }
      return { autoPaused: false, streak };
    }

    this.db
      .prepare(
        `INSERT INTO member_project_runtime_state (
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

  /**
   * Cold-start recovery: marks bot_turns left in 'running' as failed (releasing stuck
   * unread+wake_requested deliveries) and re-enqueues orphan 'queued' turns that lack
   * a pending/running scheduling_effects row.
   */
  recoverInterruptedBotTurns(nowMs = Date.now()): {
    recoveredTurnIds: string[];
    requeuedTurnIds: string[];
  } {
    const recoveredTurnIds: string[] = [];
    const requeuedTurnIds: string[] = [];

    this.db.transaction(() => {
      const runningRows = this.db
        .prepare(
          `SELECT id, trigger_delivery_id
           FROM bot_turns
           WHERE status = 'running'`,
        )
        .all() as Array<{ id: string; trigger_delivery_id: string | null }>;

      if (runningRows.length > 0) {
        const failTurnStmt = this.db.prepare(
          `UPDATE bot_turns
           SET status = 'failed',
               outcome = 'failed',
               error_message = 'Interrupted by server restart',
               duration_ms = CASE WHEN started_at IS NOT NULL THEN MAX(0, ? - started_at) ELSE 0 END,
               ended_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'running'`,
        );
        const holdDeliveryStmt = this.db.prepare(
          `UPDATE org_deliveries
           SET status = 'held', held_reason = 'interrupted_by_restart', wake_requested = 0, updated_at = ?
           WHERE id = ? AND status = 'unread'`,
        );
        for (const row of runningRows) {
          const res = failTurnStmt.run(nowMs, nowMs, nowMs, row.id);
          if (res.changes > 0) {
            recoveredTurnIds.push(row.id);
            if (row.trigger_delivery_id) {
              holdDeliveryStmt.run(nowMs, row.trigger_delivery_id);
            }
          }
        }
      }

      const orphanQueuedRows = this.db
        .prepare(
          `SELECT bt.id, bt.project_id, bt.member_id
           FROM bot_turns bt
           WHERE bt.status = 'queued'
             AND NOT EXISTS (
               SELECT 1 FROM scheduling_effects se
               WHERE se.effect_key = 'bot_turn:' || bt.id
             )`,
        )
        .all() as Array<{ id: string; project_id: string; member_id: string }>;

      for (const row of orphanQueuedRows) {
        this.options.enqueueBotTurnEffect(row.id, row.project_id, row.member_id);
        requeuedTurnIds.push(row.id);
      }
    })();

    for (const turnId of recoveredTurnIds) {
      const row = this.getTurnRow(turnId);
      if (row) {
        this.options.onTurnUpdated?.(mapBotTurnRow(row));
      }
    }

    return { recoveredTurnIds, requeuedTurnIds };
  }

  scheduleBotTurn(input: ScheduleBotTurnInput): {
    turn: BotTurn;
    deduplicated: boolean;
    held: boolean;
  } {
    const pm = this.memberTemplateService
      .listProjectOrgMembers(input.projectId)
      .find((m) => m.memberId === input.memberId && m.enabled);
    if (!pm || !isBotMemberKind(pm.kind)) {
      throw new ServiceError(`目标成员 '${input.memberId}' 不是启用的 Bot 成员`, 400, "NOT_A_BOT_MEMBER");
    }

    // Idempotency deduplication
    if (input.idempotencyKey) {
      const existing = this.db
        .prepare(
          `SELECT * FROM bot_turns
           WHERE project_id = ? AND member_id = ? AND idempotency_key = ?
           LIMIT 1`,
        )
        .get(input.projectId, input.memberId, input.idempotencyKey) as BotTurnRow | undefined;
      if (existing) {
        return { turn: mapBotTurnRow(this.getTurnRow(existing.id) ?? existing), deduplicated: true, held: existing.status === "held" };
      }
    }

    const now = Date.now();
    const hopCount = input.hopCount ?? 0;
    const isDirector = pm.orgRole === "director";
    const readScope = this.readGateway.getEffectiveReadScope(input.projectId, input.memberId);
    const profile = this.memberProfileService.ensureBotProfileForMember(input.memberId);
    const modelPrefs = (profile.turnModelPrefs ?? {}) as Record<string, unknown>;

    const projectRuntime = this.getBotProjectRuntimeState(
      input.projectId,
      input.memberId,
    );
    const check =
      !this.orgSettingsService.isFeatureEnabled("org_multi_bot_v1") && !isDirector
        ? {
            allowed: false,
            heldReason: "multi_bot_disabled",
            shouldEscalate: false,
          }
        : projectRuntime.isPaused
          ? {
              allowed: false,
              heldReason: "bot_paused",
              shouldEscalate: false,
              detail: {
                pausedReason: projectRuntime.pausedReason,
                scope: projectRuntime.source,
              },
            }
          : this.orgGuardrailService.checkPreTurnGuardrails({
              projectId: input.projectId,
              memberId: input.memberId,
              hopCount,
              threadId: input.threadId ?? null,
              isDirector,
              now,
            });

    const turnId = newId("bturn");
    const status: BotTurn["status"] = check.allowed ? "queued" : "held";
    const outcome: BotTurnOutcome = check.allowed ? "pending" : "held";

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO bot_turns (
             id, project_id, member_id, trigger_kind, trigger_message_id, trigger_delivery_id,
             trigger_item_id, trigger_ticket_id, thread_id, on_behalf_of_member_id, on_behalf_of_user_id,
             idempotency_key, hop_count, status, outcome, held_reason,
             provider_id, model_id, model_effort, driver_name, read_scope_tier,
             input_snapshot_json, context_refs_json, actions_json, output_text,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', '', ?, ?)`,
        )
        .run(
          turnId,
          input.projectId,
          input.memberId,
          input.triggerKind,
          input.triggerMessageId ?? null,
          input.triggerDeliveryId ?? null,
          input.triggerItemId ?? null,
          input.triggerTicketId ?? null,
          input.threadId ?? null,
          input.onBehalfOfMemberId ?? null,
          input.onBehalfOfUserId ?? null,
          input.idempotencyKey ?? null,
          hopCount,
          status,
          outcome,
          check.heldReason,
          typeof modelPrefs.providerId === "string" ? modelPrefs.providerId : null,
          typeof modelPrefs.modelId === "string" ? modelPrefs.modelId : null,
          typeof modelPrefs.modelEffort === "string" ? modelPrefs.modelEffort : null,
          this.botDriver.driverName,
          readScope.tier,
          stringifyJson({
            manualPrompt: input.manualPrompt ?? null,
            guardrailDetail: check.detail ?? null,
          }),
          now,
          now,
        );

      if (!check.allowed) {
        if (input.triggerDeliveryId) {
          this.db
            .prepare(
              `UPDATE org_deliveries
               SET status = 'held', held_reason = ?, wake_requested = 0, updated_at = ?
               WHERE id = ?`,
            )
            .run(check.heldReason, now, input.triggerDeliveryId);
        }
        this.orgGuardrailService.recordEvent({
          projectId: input.projectId,
          memberId: input.memberId,
          turnId,
          threadId: input.threadId ?? null,
          messageId: input.triggerMessageId ?? null,
          workItemId: input.triggerItemId ?? null,
          guardrailCode: check.heldReason ?? "guardrail_held",
          severity: check.shouldEscalate ? "critical" : "warning",
          summary: `Bot 回合已拦截 (${check.heldReason})`,
          detail: check.detail ?? {},
        });
      } else {
        this.options.enqueueBotTurnEffect(turnId, input.projectId, input.memberId);
      }
    })();

    const turn = mapBotTurnRow(this.getTurnRow(turnId)!);
    this.options.onTurnUpdated?.(turn);

    if (!check.allowed) {
      if (check.shouldEscalate) {
        this.escalateGuardrailToHuman(
          input.projectId,
          input.memberId,
          input.threadId ?? null,
          input.triggerItemId ?? null,
          check.heldReason ?? "guardrail_held",
          check.detail,
        );
      }
      return { turn, deduplicated: false, held: true };
    }

    return { turn, deduplicated: false, held: false };
  }

  private escalateGuardrailToHuman(
    projectId: string,
    botMemberId: string,
    threadId: string | null,
    workItemId: string | null,
    reason: string,
    detail?: Record<string, unknown>,
  ): void {
    const human = this.orgGraphService.findNearestHumanEscalationTarget(projectId, botMemberId);
    if (!human) return;
    const targetThreadId =
      threadId ?? this.orgMessageBus.ensureHomeThread(projectId, botMemberId, "升级告警").id;
    try {
      this.orgMessageBus.postMessage(
        projectId,
        targetThreadId,
        {
          msgType: "escalation",
          subject: `护栏拦截升级 · ${reason}`,
          bodyMd: `成员 ${botMemberId} 触发防失控护栏 \`${reason}\`，已停止自动回合等待人工介入。${detail ? `\n详情: ${JSON.stringify(detail)}` : ""}`,
          workItemId: workItemId ?? undefined,
          recipientMemberIds: [human.memberId],
          payload: { guardrailReason: reason, detail: detail ?? {} },
          idempotencyKey: `escalation:${botMemberId}:${reason}:${threadId ?? "home"}:${Math.floor(Date.now() / 60_000)}`,
        },
        { isSystem: true },
      );
    } catch {
      // Non-fatal: guardrail event & held turn already recorded
    }
  }

  async executeQueuedTurn(turnId: string): Promise<BotTurn | null> {
    const initial = this.getTurnRow(turnId);
    if (!initial || initial.status !== "queued") {
      return initial ? mapBotTurnRow(initial) : null;
    }

    if (!this.pool.tryAcquire(initial.project_id, initial.member_id)) {
      throw new EffectLaterError(150, `BotTurnPool busy for ${initial.member_id}`);
    }

    const startedAt = Date.now();
    const actions: BotTurnActionRecord[] = [];
    let callCounter = 0;
    let mcpToken: string | null = null;

    try {
      this.db
        .prepare(
          `UPDATE bot_turns SET status = 'running', started_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(startedAt, startedAt, turnId);
      const runningTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
      this.options.onTurnUpdated?.(runningTurn);

      const savedSnapshot = parseJson<{ manualPrompt?: string | null }>(
        initial.input_snapshot_json ?? "{}",
        {},
      );
      const assembled = this.readGateway.assembleBotTurnContext({
        projectId: initial.project_id,
        memberId: initial.member_id,
        triggerKind: initial.trigger_kind,
        triggerMessageId: initial.trigger_message_id,
        triggerItemId: initial.trigger_item_id,
        triggerTicketId: initial.trigger_ticket_id,
        threadId: initial.thread_id,
        onBehalfOfMemberId: initial.on_behalf_of_member_id,
        manualPrompt: savedSnapshot.manualPrompt ?? null,
      });
      const triggerIsPrivateDm = Boolean(assembled.inputSnapshot.triggerIsPrivateDm);
      const contextRefs: BotTurnContextRef[] = [...assembled.contextRefs];

      const recordRef = (kind: string, id: string, label?: string) => {
        if (!contextRefs.some((r) => r.kind === kind && r.id === id)) {
          contextRefs.push({ kind, id, ...(label ? { label } : {}) });
        }
      };

      this.activeRecorders.set(turnId, {
        recordAction: (rec) => actions.push(rec),
        recordRef,
        nextCallIndex: () => callCounter++,
      });

      const callTool = async (toolName: string, args: Record<string, unknown>) => {
        const idx = callCounter++;
        return this.gsorgExecutor.execute(
          {
            projectId: initial.project_id,
            memberId: initial.member_id,
            botTurnId: turnId,
            onBehalfOfMemberId: initial.on_behalf_of_member_id,
            onBehalfOfUserId: initial.on_behalf_of_user_id,
            readScopeTier: assembled.readScopeTier,
            triggerThreadId: initial.thread_id,
            triggerMessageId: initial.trigger_message_id,
            triggerIsPrivateDm,
            hopCount: initial.hop_count,
            callIndex: idx,
            onActionRecorded: (rec) => actions.push(rec),
            onContextRefRead: recordRef,
          },
          toolName,
          args,
        );
      };

      // Issue short-lived gsorg MCP token for real ACP bot turns
      mcpToken = this.mcpGateway.issueToken({
        role: "bot",
        projectId: initial.project_id,
        memberId: initial.member_id,
        botTurnId: turnId,
        onBehalfOfMemberId: initial.on_behalf_of_member_id ?? null,
        onBehalfOfUserId: initial.on_behalf_of_user_id ?? null,
        readScopeTier: assembled.readScopeTier,
        triggerThreadId: initial.thread_id ?? null,
        triggerMessageId: initial.trigger_message_id ?? null,
        triggerIsPrivateDm,
        hopCount: initial.hop_count,
      });
      const mcpHttpUrl = this.mcpGateway.getPort() ? this.mcpGateway.getHttpMcpUrl(mcpToken) : null;

      const resolvedModel = this.options.resolveBotModelTarget
        ? await this.options.resolveBotModelTarget({
            preferredProviderId: initial.provider_id,
            preferredModelId: initial.model_id,
            preferredEffort: initial.model_effort,
          })
        : null;
      if (resolvedModel && !resolvedModel.ok) {
        const endedAt = Date.now();
        this.db.transaction(() => {
          this.db
            .prepare(
              `UPDATE bot_turns
               SET status = 'held', outcome = 'held', held_reason = ?, error_message = ?,
                   duration_ms = ?, ended_at = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(
              resolvedModel.heldReason,
              resolvedModel.detail,
              Math.max(0, endedAt - startedAt),
              endedAt,
              endedAt,
              turnId,
            );
          if (initial.trigger_delivery_id) {
            this.db
              .prepare(
                `UPDATE org_deliveries
                 SET status = 'held', held_reason = ?, wake_requested = 0, updated_at = ?
                 WHERE id = ?`,
              )
              .run(resolvedModel.heldReason, endedAt, initial.trigger_delivery_id);
          }
          this.orgGuardrailService.recordEvent({
            projectId: initial.project_id,
            memberId: initial.member_id,
            turnId,
            threadId: initial.thread_id,
            messageId: initial.trigger_message_id,
            workItemId: initial.trigger_item_id,
            guardrailCode: resolvedModel.heldReason,
            severity: "warning",
            summary: `Bot 回合已挂起 (${resolvedModel.heldReason})`,
            detail: { detail: resolvedModel.detail },
          });
        })();
        const heldTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
        this.options.onTurnUpdated?.(heldTurn);
        return heldTurn;
      }

      const effectiveProviderId = resolvedModel?.ok ? resolvedModel.providerId : initial.provider_id;
      const effectiveModelId = resolvedModel?.ok ? resolvedModel.modelId : initial.model_id;
      const effectiveModelEffort = resolvedModel?.ok
        ? resolvedModel.modelEffort
        : initial.model_effort;

      const result = await this.botDriver.executeTurn({
        turnId,
        projectId: initial.project_id,
        memberId: initial.member_id,
        prompt: assembled.prompt,
        providerId: effectiveProviderId,
        modelId: effectiveModelId,
        modelEffort: effectiveModelEffort,
        readScopeTier: assembled.readScopeTier,
        mcpToken,
        mcpHttpUrl,
        callTool,
      });

      const endedAt = Date.now();
      const outputText = (result.outputText ?? "").trim();
      const hasSuccessfulTool = actions.some((a) => a.ok);
      const isNoReply = isNoReplyResponse(outputText);
      const outcome: BotTurnOutcome = hasSuccessfulTool
        ? "acted"
        : isNoReply
          ? "no_reply"
          : outputText.length > 0
            ? "acted"
            : "empty_turn";
      const status: BotTurn["status"] = outcome === "no_reply" ? "noop" : "completed";

      const inTok = Math.max(0, Math.floor(result.inputTokens ?? 0));
      const outTok = Math.max(0, Math.floor(result.outputTokens ?? 0));
      const totTok = Math.max(0, Math.floor(result.totalTokens ?? inTok + outTok));
      const costUsd = Math.max(0, Number((result.estimatedCostUsd ?? 0).toFixed(6)));

      let streakRes = { streak: 0, autoPaused: false };
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE bot_turns
             SET status = ?, outcome = ?, provider_id = ?, model_id = ?, driver_name = ?,
                 read_scope_tier = ?, input_snapshot_json = ?, context_refs_json = ?,
                 actions_json = ?, output_text = ?, input_tokens = ?, output_tokens = ?,
                 total_tokens = ?, estimated_cost_usd = ?, tool_call_count = ?,
                 duration_ms = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            status,
            outcome,
            result.providerId ?? effectiveProviderId,
            result.modelId ?? effectiveModelId,
            result.driverName,
            assembled.readScopeTier,
            stringifyJson(assembled.inputSnapshot),
            stringifyJson(contextRefs),
            stringifyJson(actions),
            outputText,
            inTok,
            outTok,
            totTok,
            costUsd,
            actions.length,
            Math.max(0, endedAt - startedAt),
            endedAt,
            endedAt,
            turnId,
          );

        if (initial.trigger_delivery_id) {
          this.db
            .prepare(
              `UPDATE org_deliveries SET status = 'acted', acted_at = ?, updated_at = ? WHERE id = ?`,
            )
            .run(endedAt, endedAt, initial.trigger_delivery_id);
        }

        streakRes = this.recordTurnCompletionAndCheckEmptyStreak(
          initial.project_id,
          initial.member_id,
          outcome,
          endedAt,
        );
      })();
      if (streakRes.autoPaused) {
        this.escalateGuardrailToHuman(
          initial.project_id,
          initial.member_id,
          initial.thread_id,
          initial.trigger_item_id,
          "consecutive_empty_turns",
          { streak: streakRes.streak },
        );
        this.options.onMemberUpdated?.(initial.project_id, initial.member_id);
      }

      const doneTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
      this.options.onTurnUpdated?.(doneTurn);
      return doneTurn;
    } catch (err) {
      const endedAt = Date.now();
      const message = err instanceof Error ? err.message : String(err);
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE bot_turns
             SET status = 'failed', outcome = 'failed', error_message = ?,
                 actions_json = ?, tool_call_count = ?, duration_ms = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            message.slice(0, 1000),
            stringifyJson(actions),
            actions.length,
            Math.max(0, endedAt - startedAt),
            endedAt,
            endedAt,
            turnId,
          );
        if (initial.trigger_delivery_id) {
          this.db
            .prepare(
              `UPDATE org_deliveries
               SET status = 'held', held_reason = 'bot_turn_failed', wake_requested = 0, updated_at = ?
               WHERE id = ? AND status = 'unread'`,
            )
            .run(endedAt, initial.trigger_delivery_id);
        }
      })();
      const failedTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
      this.options.onTurnUpdated?.(failedTurn);
      return failedTurn;
    } finally {
      this.activeRecorders.delete(turnId);
      if (mcpToken) {
        this.mcpGateway.revokeToken(mcpToken);
      }
      this.pool.release(initial.project_id, initial.member_id);
      this.options.kickEffects();
    }
  }

  /** Routes real ACP `gsorg` MCP tool calls through the live turn recorder. */
  async handleMcpToolCall(
    session: {
      projectId: string;
      memberId?: string;
      botTurnId?: string;
      onBehalfOfMemberId?: string | null;
      onBehalfOfUserId?: string | null;
      readScopeTier?: ReadScopeTier;
      triggerThreadId?: string | null;
      triggerMessageId?: string | null;
      triggerIsPrivateDm?: boolean;
      hopCount?: number;
    },
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (!session.memberId || !session.botTurnId) {
      throw new Error("Bot MCP token missing memberId or botTurnId");
    }
    const recorder = this.activeRecorders.get(session.botTurnId);
    return this.gsorgExecutor.execute(
      {
        projectId: session.projectId,
        memberId: session.memberId,
        botTurnId: session.botTurnId,
        onBehalfOfMemberId: session.onBehalfOfMemberId ?? null,
        onBehalfOfUserId: session.onBehalfOfUserId ?? null,
        readScopeTier: session.readScopeTier ?? "R0",
        triggerThreadId: session.triggerThreadId ?? null,
        triggerMessageId: session.triggerMessageId ?? null,
        triggerIsPrivateDm: Boolean(session.triggerIsPrivateDm),
        hopCount: session.hopCount ?? 0,
        callIndex: recorder ? recorder.nextCallIndex() : 0,
        onActionRecorded: recorder ? recorder.recordAction : undefined,
        onContextRefRead: recorder ? recorder.recordRef : undefined,
      },
      toolName,
      args,
    );
  }

  /**
   * Pass-through回流: wakes ONLY the ticket's owning bot member (not Director) on
   * terminal / waiting_human transitions, and checks ticket failure circuit breaker.
   */
  onTicketResultForBot(ticketId: string): void {
    const row = this.db
      .prepare(
        `SELECT id, project_id, title, status, owner_member_id, item_id, updated_at
         FROM scheduling_tickets
         WHERE id = ?
         LIMIT 1`,
      )
      .get(ticketId) as
      | {
          id: string;
          project_id: string;
          title: string;
          status: string;
          owner_member_id: string | null;
          item_id: string | null;
          updated_at: number;
        }
      | undefined;
    if (!row || !row.owner_member_id) return;

    const isWakeStatus =
      row.status === "merged" ||
      row.status === "failed" ||
      row.status === "blocked" ||
      row.status === "waiting_human";
    if (!isWakeStatus) return;

    // Check failure circuit breaker on linked Work Item
    if ((row.status === "failed" || row.status === "blocked") && row.item_id) {
      const cb = this.orgGuardrailService.checkTicketFailureCircuitBreaker(
        row.project_id,
        row.item_id,
      );
      if (cb.tripped) {
        this.orgGuardrailService.recordEvent({
          projectId: row.project_id,
          memberId: row.owner_member_id,
          workItemId: row.item_id,
          guardrailCode: "ticket_circuit_breaker",
          severity: "critical",
          summary: `关联工单同指纹失败 ${cb.count} 次，Item 已自动转为 needs_you`,
          detail: cb,
        });
        const human = this.orgGraphService.findNearestHumanEscalationTarget(
          row.project_id,
          row.owner_member_id,
        );
        if (human) {
          const item = this.workItemService.getWorkItem(row.project_id, row.item_id);
          if (item && item.status !== "needs_you" && item.status !== "done" && item.status !== "canceled") {
            try {
              this.workItemService.askHumanOnWorkItem(
                row.project_id,
                row.item_id,
                {
                  expectedVersion: item.version,
                  needsYouMemberId: human.memberId,
                  question: `工单连续 ${cb.count} 次因相同原因失败（${cb.fingerprint}），是否停止重试？`,
                  options: [
                    { id: "pause", label: "暂停重试并排查", recommended: true },
                    { id: "retry", label: "继续重试一次" },
                  ],
                  multiSelect: false,
                },
                { memberId: row.owner_member_id },
              );
            } catch {
              // Item may have transitioned concurrently
            }
          }
        }
      }
    }

    const ownerPm = this.memberTemplateService
      .listProjectOrgMembers(row.project_id)
      .find((m) => m.memberId === row.owner_member_id && m.enabled);
    if (!ownerPm || !isBotMemberKind(ownerPm.kind) || ownerPm.orgRole === "director") return;

    this.scheduleBotTurn({
      projectId: row.project_id,
      memberId: row.owner_member_id,
      triggerKind: "ticket_result",
      triggerTicketId: row.id,
      triggerItemId: row.item_id,
      idempotencyKey: `ticket-result:${row.id}:${row.status}:${row.updated_at}`,
      hopCount: 0,
    });
  }

  // ==================== Cost Attribution ====================

  getProjectCostSummary(projectId: string, windowDays = 7): OrgProjectCostSummary {
    const days = Math.min(90, Math.max(1, Math.floor(windowDays)));
    const sinceTs = Date.now() - days * 86_400_000;
    const limits = this.orgGraphService.getEffectiveProjectLimits(projectId);

    const turnRows = this.db
      .prepare(
        `SELECT bt.member_id, bt.trigger_item_id, bt.status, bt.held_reason,
                bt.total_tokens, bt.estimated_cost_usd,
                COALESCE(m.display_name, bt.member_id) AS display_name,
                COALESCE(m.kind, 'bot') AS kind
         FROM bot_turns bt
         LEFT JOIN members m ON m.id = bt.member_id
         WHERE bt.project_id = ? AND bt.created_at >= ?`,
      )
      .all(projectId, sinceTs) as Array<{
      member_id: string;
      trigger_item_id: string | null;
      status: string;
      held_reason: string | null;
      total_tokens: number;
      estimated_cost_usd: number;
      display_name: string;
      kind: string;
    }>;

    const jobRows = this.db
      .prepare(
        `SELECT owner_member_id, item_id, input_tokens, cached_tokens, output_tokens, cost_usd
         FROM orca_worker_jobs
         WHERE project_id = ? AND updated_at >= ?`,
      )
      .all(projectId, sinceTs) as Array<{
      owner_member_id: string | null;
      item_id: string | null;
      input_tokens: number;
      cached_tokens: number;
      output_tokens: number;
      cost_usd: number;
    }>;

    const memberMeta = new Map(
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .map((m) => [m.memberId, { displayName: m.displayName, kind: m.kind }]),
    );
    const missingMemberIds = new Set<string>();
    for (const j of jobRows) {
      if (j.owner_member_id && !memberMeta.has(j.owner_member_id)) {
        missingMemberIds.add(j.owner_member_id);
      }
    }
    for (const t of turnRows) {
      if (t.member_id && !memberMeta.has(t.member_id) && !t.display_name) {
        missingMemberIds.add(t.member_id);
      }
    }
    if (missingMemberIds.size > 0) {
      const ids = Array.from(missingMemberIds);
      const placeholders = ids.map(() => "?").join(", ");
      const extraRows = this.db
        .prepare(`SELECT id, display_name, kind FROM members WHERE id IN (${placeholders})`)
        .all(...ids) as Array<{ id: string; display_name: string; kind: string }>;
      for (const row of extraRows) {
        if (row.display_name?.trim()) {
          const kind: "human" | "bot" | "agent" | "pipeline" =
            row.kind === "bot" || row.kind === "agent" || row.kind === "pipeline"
              ? row.kind
              : "human";
          memberMeta.set(row.id, { displayName: row.display_name.trim(), kind });
        }
      }
    }
    const byMemberMap = new Map<string, OrgMemberCostAttribution>();
    const ensureMember = (id: string, name?: string, kind?: string): OrgMemberCostAttribution => {
      let entry = byMemberMap.get(id);
      if (!entry) {
        const meta = memberMeta.get(id);
        entry = {
          memberId: id,
          displayName: name ?? meta?.displayName ?? id,
          kind: kind ?? meta?.kind ?? "bot",
          turnCount: 0,
          heldCount: 0,
          coordinationTokens: 0,
          coordinationCostUsd: 0,
          executionTokens: 0,
          executionCostUsd: 0,
          totalCostUsd: 0,
        };
        byMemberMap.set(id, entry);
      }
      return entry;
    };

    const byItemMap = new Map<string, OrgItemCostAttribution>();
    const ensureItem = (itemId: string): OrgItemCostAttribution | null => {
      const existing = byItemMap.get(itemId);
      if (existing) return existing;
      const wi = this.workItemService.getWorkItem(projectId, itemId);
      if (!wi) return null;
      const created: OrgItemCostAttribution = {
        itemId: wi.id,
        itemNumber: wi.number,
        title: wi.title,
        status: wi.status,
        turnCount: 0,
        coordinationTokens: 0,
        coordinationCostUsd: 0,
        executionTokens: 0,
        executionCostUsd: 0,
        totalCostUsd: 0,
      };
      byItemMap.set(itemId, created);
      return created;
    };

    let coordinationTurns = 0;
    let heldTurns = 0;
    let coordinationTokens = 0;
    let coordinationCostUsd = 0;
    const heldByReason: Record<string, number> = {};

    for (const t of turnRows) {
      coordinationTurns += 1;
      const isHeld = t.status === "held";
      if (isHeld) {
        heldTurns += 1;
        const rk = t.held_reason ?? "unknown";
        heldByReason[rk] = (heldByReason[rk] ?? 0) + 1;
      }
      coordinationTokens += t.total_tokens ?? 0;
      coordinationCostUsd += t.estimated_cost_usd ?? 0;

      const m = ensureMember(t.member_id, t.display_name, t.kind);
      m.turnCount += 1;
      if (isHeld) m.heldCount += 1;
      m.coordinationTokens += t.total_tokens ?? 0;
      m.coordinationCostUsd += t.estimated_cost_usd ?? 0;

      if (t.trigger_item_id) {
        const it = ensureItem(t.trigger_item_id);
        if (it) {
          it.turnCount += 1;
          it.coordinationTokens += t.total_tokens ?? 0;
          it.coordinationCostUsd += t.estimated_cost_usd ?? 0;
        }
      }
    }

    let executionTokens = 0;
    let executionCostUsd = 0;
    for (const j of jobRows) {
      const toks = (j.input_tokens ?? 0) + (j.cached_tokens ?? 0) + (j.output_tokens ?? 0);
      const usd = j.cost_usd ?? 0;
      executionTokens += toks;
      executionCostUsd += usd;
      if (j.owner_member_id) {
        const m = ensureMember(j.owner_member_id);
        m.executionTokens += toks;
        m.executionCostUsd += usd;
      }
      if (j.item_id) {
        const it = ensureItem(j.item_id);
        if (it) {
          it.executionTokens += toks;
          it.executionCostUsd += usd;
        }
      }
    }

    const roundUsd = (v: number) => Number(v.toFixed(6));
    const totalCostUsd = roundUsd(coordinationCostUsd + executionCostUsd);
    const overheadRatioPct =
      totalCostUsd > 0 ? Number(((coordinationCostUsd / totalCostUsd) * 100).toFixed(1)) : 0;

    const byMember = Array.from(byMemberMap.values())
      .map((m) => ({
        ...m,
        coordinationCostUsd: roundUsd(m.coordinationCostUsd),
        executionCostUsd: roundUsd(m.executionCostUsd),
        totalCostUsd: roundUsd(m.coordinationCostUsd + m.executionCostUsd),
      }))
      .sort((a, b) => b.totalCostUsd - a.totalCostUsd || b.turnCount - a.turnCount);

    const byItem = Array.from(byItemMap.values())
      .map((i) => ({
        ...i,
        coordinationCostUsd: roundUsd(i.coordinationCostUsd),
        executionCostUsd: roundUsd(i.executionCostUsd),
        totalCostUsd: roundUsd(i.coordinationCostUsd + i.executionCostUsd),
      }))
      .sort((a, b) => b.totalCostUsd - a.totalCostUsd || b.turnCount - a.turnCount);

    return OrgProjectCostSummarySchema.parse({
      projectId,
      windowDays: days,
      sinceTs,
      coordinationTurns,
      heldTurns,
      coordinationTokens,
      coordinationCostUsd: roundUsd(coordinationCostUsd),
      executionTokens,
      executionCostUsd: roundUsd(executionCostUsd),
      totalCostUsd,
      overheadRatioPct,
      dailyBudgetUsd: limits.dailyBudgetUsd,
      byMember,
      byItem,
      heldByReason,
    });
  }
}
