import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  BotTurnSchema,
  DEFAULT_MEMBER_RUNTIME_POLICY,
  DEFAULT_ORG_GUARDRAIL_CONFIG,
  OrgProjectCostSummarySchema,
  getAllowedGsorgToolNames,
  isBotMemberKind,
  isGreetingOrSmalltalkMessage,
  isNoReplyResponse,
  redactSensitiveText,
  type BotReplyPolicy,
  type BotTurn,
  type BotTurnActionRecord,
  type BotTurnContextRef,
  type BotTurnDeltaEvent,
  type BotTurnOutcome,
  type BotTurnTriggerKind,
  type MemberRuntimeTokenPolicy,
  type MemberUsageSource,
  type OrgItemCostAttribution,
  type OrgMemberCostAttribution,
  type OrgProjectCostSummary,
  type ReadScopeTier,
  type RuntimeModelTier,
} from "@gamestudio/protocol";
import type { AcpPromptUsage } from "../scheduling/acp-client.js";
import type {
  BotResidentHibernationInfo,
  BotResidentMcpContext,
  BotResidentTurnResult,
  BotResidentTurnSpec,
} from "../scheduling/acp-runtime-driver.js";
import { EffectLaterError } from "../scheduling/effects-queue.js";
import {
  BOT_SANDBOX_POLICY,
  type AgentRuntimeDriver,
  type DriverUpdateEvent,
} from "../scheduling/runtime-driver.js";
import type { SchedulingMcpGateway } from "../scheduling/scheduling-mcp-gateway.js";
import { ServiceError, parseJson, stringifyJson } from "../services/json-helpers.js";
import { logRuntimeEvent } from "../lib/runtime-log.js";
import {
  createTraceId,
  getDefaultLocalDiagnosticLogger,
  redactSensitiveValue,
  runWithDiagContext,
  type LocalDiagSpanHandle,
} from "../diagnostics/index.js";
import type { GsorgToolExecutor } from "./gsorg-tool-executor.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberReadContextGateway } from "./member-read-context-gateway.js";
import { MemberResidentSessionService } from "./member-resident-session-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgGuardrailService } from "./org-guardrail-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import { getOrgScopedTables } from "./org-scope.js";
import { SupervisorMissionService } from "./supervisor-mission-service.js";
import type { WorkItemService } from "./work-item-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

const COMPLEX_TURN_KEYWORDS =
  /(?:架构|规划|方案|汇总|总结|复盘|里程碑|升级|拍板|评审|冲突|拆解|路线图|plan|architecture|summary|rollup|escalat|roadmap|review)/i;

/**
 * Classifies a bot turn into `economy` / `standard` / `flagship` according to the active
 * `MemberRuntimeTokenPolicy`. Routine chat/triage uses `coordinationDefaultTier`; complex
 * planning, escalation, handoff, and digest turns use `complexDecisionTier`.
 */
export function classifyBotTurnModelTier(input: {
  triggerKind: string;
  triggerMsgType?: string | null;
  text?: string | null;
  policy?: Pick<MemberRuntimeTokenPolicy, "coordinationDefaultTier" | "complexDecisionTier">;
}): RuntimeModelTier {
  const policy = input.policy ?? DEFAULT_MEMBER_RUNTIME_POLICY;
  const msgType = (input.triggerMsgType ?? "").toLowerCase();
  if (
    input.triggerKind === "digest" ||
    msgType === "escalation" ||
    msgType === "decision" ||
    msgType === "handoff"
  ) {
    return policy.complexDecisionTier;
  }
  if (input.text && COMPLEX_TURN_KEYWORDS.test(input.text)) {
    return policy.complexDecisionTier;
  }
  return policy.coordinationDefaultTier;
}

// ==================== BotDriver Abstraction ====================

export interface BotDriverTurnRequest {
  turnId: string;
  projectId: string;
  memberId: string;
  prompt: string;
  coldFallbackPrompt?: string;
  savedDriverSessionId?: string | null;
  forceFreshSession?: boolean;
  warmSessionPoolMaxEntries?: number;
  warmSessionRotationTurns?: number;
  warmSessionMaxIdleMs?: number;
  mcpContext?: BotResidentMcpContext;
  onBeforeEvict?: (info: BotResidentHibernationInfo) => void;
  onUpdate?: (event: DriverUpdateEvent) => void;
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
  cachedInputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  usageSource?: MemberUsageSource;
  driverSessionId?: string | null;
  warmSessionReused?: boolean;
  resumedViaLoadSession?: boolean;
  modelTier?: RuntimeModelTier;
}

export interface BotDriver {
  readonly driverName: string;
  executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult>;
}

interface ResidentCapableRuntimeDriver extends AgentRuntimeDriver {
  startBotResidentTurn?: (spec: BotResidentTurnSpec) => Promise<BotResidentTurnResult>;
}

/**
 * Lazy, on-demand ACP BotDriver.
 * Prefers `startBotResidentTurn()` on resident-capable runtime drivers while preserving
 * backward-compatible fallback to `startSession()` for legacy/mock drivers.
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

    const residentDriver = this.runtimeDriver as ResidentCapableRuntimeDriver;
    if (typeof residentDriver.startBotResidentTurn === "function") {
      const res = await residentDriver.startBotResidentTurn({
        projectId: req.projectId,
        memberId: req.memberId,
        providerId,
        modelId,
        modelEffort,
        prompt: req.prompt,
        coldFallbackPrompt: req.coldFallbackPrompt,
        savedDriverSessionId: req.savedDriverSessionId,
        forceFreshSession: req.forceFreshSession,
        poolMaxEntries: req.warmSessionPoolMaxEntries,
        maxTurns: req.warmSessionRotationTurns,
        maxIdleMs: req.warmSessionMaxIdleMs,
        mcpContext: req.mcpContext ?? {
          botTurnId: req.turnId,
          readScopeTier: req.readScopeTier,
        },
        onBeforeEvict: req.onBeforeEvict,
        onUpdate: req.onUpdate,
      });

      const actualUsage = res.usage;
      if (actualUsage && actualUsage.usageSource === "provider_actual") {
        return {
          outputText: res.text ?? "",
          driverName: this.driverName,
          providerId: res.providerId,
          modelId: res.modelId ?? modelId,
          driverSessionId: res.sessionId,
          warmSessionReused: res.warmSessionReused,
          resumedViaLoadSession: res.resumedViaLoadSession,
          inputTokens: actualUsage.inputTokens,
          cachedInputTokens: actualUsage.cachedInputTokens,
          outputTokens: actualUsage.outputTokens,
          totalTokens: actualUsage.totalTokens,
          estimatedCostUsd: actualUsage.costUsd,
          usageSource: "provider_actual",
        };
      }

      const sentPrompt = res.warmSessionReused
        ? req.prompt
        : (req.coldFallbackPrompt ?? req.prompt);
      const estimatedIn = Math.max(1, Math.ceil(sentPrompt.length / 4));
      const estimatedOut = Math.max(0, Math.ceil((res.text ?? "").length / 4));
      return {
        outputText: res.text ?? "",
        driverName: this.driverName,
        providerId: res.providerId,
        modelId: res.modelId ?? modelId,
        driverSessionId: res.sessionId,
        warmSessionReused: res.warmSessionReused,
        resumedViaLoadSession: res.resumedViaLoadSession,
        inputTokens: estimatedIn,
        cachedInputTokens: 0,
        outputTokens: estimatedOut,
        totalTokens: estimatedIn + estimatedOut,
        estimatedCostUsd: Number(((estimatedIn + estimatedOut) * 0.000001).toFixed(6)),
        usageSource: "estimated",
      };
    }

    const baseTemp = process.env.TMPDIR?.trim() || os.tmpdir();
    const scratchDir = fs.mkdtempSync(path.join(baseTemp, "gs-bot-turn-"));
    let sessionId: string | null = null;
    try {
      const handle = (await this.runtimeDriver.startSession({
        projectId: req.projectId,
        role: "bot",
        providerId,
        modelId,
        modelEffort,
        cwd: scratchDir,
        initialPrompt: req.coldFallbackPrompt ?? req.prompt,
        sandboxPolicy: BOT_SANDBOX_POLICY,
        mcpToken: req.mcpToken,
        mcpHttpUrl: req.mcpHttpUrl ?? undefined,
        onUpdate: req.onUpdate,
      })) as Awaited<ReturnType<AgentRuntimeDriver["startSession"]>> & {
        usage?: AcpPromptUsage | null;
      };
      sessionId = handle.sessionId;
      if (handle.usage && handle.usage.usageSource === "provider_actual") {
        return {
          outputText: handle.text ?? "",
          driverName: this.driverName,
          providerId: handle.providerId,
          modelId: handle.modelId ?? modelId,
          driverSessionId: handle.sessionId,
          warmSessionReused: false,
          resumedViaLoadSession: false,
          inputTokens: handle.usage.inputTokens,
          cachedInputTokens: handle.usage.cachedInputTokens,
          outputTokens: handle.usage.outputTokens,
          totalTokens: handle.usage.totalTokens,
          estimatedCostUsd: handle.usage.costUsd,
          usageSource: "provider_actual",
        };
      }
      const estimatedIn = Math.max(1, Math.ceil((req.coldFallbackPrompt ?? req.prompt).length / 4));
      const estimatedOut = Math.max(0, Math.ceil((handle.text ?? "").length / 4));
      return {
        outputText: handle.text ?? "",
        driverName: this.driverName,
        providerId: handle.providerId,
        modelId: handle.modelId ?? modelId,
        driverSessionId: handle.sessionId,
        warmSessionReused: false,
        resumedViaLoadSession: false,
        inputTokens: estimatedIn,
        cachedInputTokens: 0,
        outputTokens: estimatedOut,
        totalTokens: estimatedIn + estimatedOut,
        estimatedCostUsd: Number(((estimatedIn + estimatedOut) * 0.000001).toFixed(6)),
        usageSource: "estimated",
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
  cached_input_tokens?: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  usage_source?: string;
  model_tier?: string | null;
  mission_id?: string | null;
  warm_session_reused?: number;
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
    cachedInputTokens: row.cached_input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    totalTokens: row.total_tokens ?? 0,
    estimatedCostUsd: row.estimated_cost_usd ?? 0,
    usageSource: row.usage_source === "provider_actual" ? "provider_actual" : "estimated",
    modelTier:
      row.model_tier === "economy" ||
      row.model_tier === "standard" ||
      row.model_tier === "flagship"
        ? row.model_tier
        : null,
    missionId: row.mission_id ?? null,
    warmSessionReused: row.warm_session_reused === 1,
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
  missionId?: string | null;
  desiredModelTier?: RuntimeModelTier | null;
  extraSnapshot?: Record<string, unknown> | null;
  bypassDynamicGroupMessageCap?: boolean;
  triggerSenderKind?: "human" | "bot" | "agent" | "pipeline" | null;
  bypassBudgetGuardrail?: boolean;
}

export interface BotTurnRunnerOptions {
  enqueueBotTurnEffect: (turnId: string, projectId: string, memberId: string) => void;
  kickEffects: () => void;
  onTurnUpdated?: (turn: BotTurn) => void;
  onTurnDelta?: (event: BotTurnDeltaEvent) => void;
  streamFlushIntervalMs?: number;
  toolStatusDelayMs?: number;
  onMemberUpdated?: (projectId: string, memberId: string) => void;
  residentSessionService?: MemberResidentSessionService;
  missionService?: SupervisorMissionService;
  resolveBotModelTarget?: (input: {
    preferredProviderId: string | null;
    preferredModelId: string | null;
    preferredEffort: string | null;
    modelTier?: RuntimeModelTier;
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
  private readonly residentSessionService: MemberResidentSessionService;
  private readonly missionService: SupervisorMissionService;
  private readonly activeRecorders = new Map<
    string,
    {
      recordAction: (r: BotTurnActionRecord) => void;
      recordRef: (kind: string, id: string, label?: string) => void;
      nextCallIndex: () => number;
      getMissionId: () => string | null;
      turnSpan?: LocalDiagSpanHandle;
      ensureActiveMission: (titleHint: string) => string | null;
      onMissionWorkBound: (missionId: string) => void;
      replyPolicy: BotReplyPolicy;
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
    this.residentSessionService =
      this.options.residentSessionService ?? new MemberResidentSessionService(this.db);
    this.missionService =
      this.options.missionService ?? new SupervisorMissionService(this.db);
    this.pool = new BotTurnPool(() => {
      const cfg = this.orgSettingsService.getOrgSettings().guardrails;
      return {
        projectConcurrency: cfg.botPoolProjectConcurrency,
        studioConcurrency: cfg.botPoolStudioConcurrency,
      };
    });
  }

  getResidentSessionService(): MemberResidentSessionService {
    return this.residentSessionService;
  }

  getMissionService(): SupervisorMissionService {
    return this.missionService;
  }

  getGsorgToolExecutor(): GsorgToolExecutor {
    return this.gsorgExecutor;
  }

  private resolveTurnMissionId(input: {
    projectId?: string;
    explicitMissionId?: string | null;
    threadId?: string | null;
    itemId?: string | null;
    ticketId?: string | null;
    triggerMessageId?: string | null;
  }): string | null {
    if (input.projectId && getOrgScopedTables(input.projectId).isGlobal) return null;
    if (input.explicitMissionId?.trim()) return input.explicitMissionId.trim();
    if (input.triggerMessageId && input.projectId) {
      const t = getOrgScopedTables(input.projectId);
      const msgRow = this.db
        .prepare(`SELECT payload_json FROM ${t.orgMessages} WHERE id = ? AND project_id = ? LIMIT 1`)
        .get(input.triggerMessageId, input.projectId) as { payload_json?: string | null } | undefined;
      if (msgRow?.payload_json) {
        const msgPayload = parseJson<Record<string, unknown>>(msgRow.payload_json, {});
        if (typeof msgPayload.missionId === "string" && msgPayload.missionId.trim()) {
          return msgPayload.missionId.trim();
        }
        if (msgPayload.skipMissionInherit === true) {
          return null;
        }
      }
    }
    if (input.threadId) {
      const tr = this.db
        .prepare(
          `SELECT ot.mission_id, sm.status AS mission_status
           FROM org_threads ot
           LEFT JOIN supervisor_missions sm ON sm.id = ot.mission_id
           WHERE ot.id = ?
           LIMIT 1`,
        )
        .get(input.threadId) as
        | { mission_id?: string | null; mission_status?: string | null }
        | undefined;
      if (
        tr?.mission_id &&
        (tr.mission_status === "open" ||
          tr.mission_status === "in_progress" ||
          tr.mission_status === "awaiting_summary")
      ) {
        return tr.mission_id;
      }
    }
    if (input.itemId) {
      const wi = this.db
        .prepare("SELECT mission_id FROM work_items WHERE id = ? LIMIT 1")
        .get(input.itemId) as { mission_id?: string | null } | undefined;
      if (wi?.mission_id) return wi.mission_id;
    }
    if (input.ticketId) {
      const st = this.db
        .prepare("SELECT mission_id FROM scheduling_tickets WHERE id = ? LIMIT 1")
        .get(input.ticketId) as { mission_id?: string | null } | undefined;
      if (st?.mission_id) return st.mission_id;
    }
    return null;
  }

  private hasActiveTurnForMission(missionId: string): boolean {
    for (const rec of this.activeRecorders.values()) {
      if (rec.getMissionId() === missionId) return true;
    }
    return false;
  }

  private settleUnboundOpenMissionOnTurnEnd(
    projectId: string,
    missionId: string | null,
    threadId: string | null,
    turnStartedAt: number,
    outcome: BotTurnOutcome,
    endedAt: number,
  ): void {
    if (!missionId || getOrgScopedTables(projectId).isGlobal) return;
    const mission = this.missionService.getMission(projectId, missionId);
    if (!mission) return;
    if (mission.status !== "open") {
      this.missionService.syncMissionOperationalStatus(projectId, missionId, {
        hasRunningBotTurn: false,
        now: endedAt,
      });
      return;
    }
    const ticketCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM scheduling_tickets
           WHERE mission_id = ? AND archived_at IS NULL`,
        )
        .get(missionId) as { cnt: number }
    ).cnt;
    const workItemCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM work_items
           WHERE mission_id = ? AND archived_at IS NULL`,
        )
        .get(missionId) as { cnt: number }
    ).cnt;
    const activeDynamicGroupCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM org_threads
           WHERE mission_id = ? AND is_dynamic_group = 1 AND group_status = 'active'`,
        )
        .get(missionId) as { cnt: number }
    ).cnt;
    const pendingDecisionCount = threadId
      ? (
          this.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM org_messages
               WHERE project_id = ? AND thread_id = ? AND msg_type = 'decision'
                 AND created_at >= ?`,
            )
            .get(projectId, threadId, turnStartedAt) as { cnt: number }
        ).cnt
      : 0;
    if (
      ticketCount > 0 ||
      workItemCount > 0 ||
      activeDynamicGroupCount > 0 ||
      pendingDecisionCount > 0
    ) {
      this.missionService.updateMissionStatus(projectId, missionId, "in_progress", {
        now: endedAt,
      });
      this.missionService.syncMissionOperationalStatus(projectId, missionId, {
        hasRunningBotTurn: false,
        now: endedAt,
      });
      return;
    }
    if (
      outcome === "acted" ||
      outcome === "no_reply" ||
      outcome === "held" ||
      outcome === "failed" ||
      outcome === "empty_turn"
    ) {
      this.missionService.updateMissionStatus(projectId, missionId, "canceled", {
        now: endedAt,
      });
    }
  }

  markTurnDeadLetterFailed(turnId: string, errorMessage: string): BotTurn | null {
    const existing = this.getTurnRow(turnId);
    if (!existing) return null;
    if (existing.status !== "queued" && existing.status !== "running") {
      return mapBotTurnRow(existing);
    }
    const t = getOrgScopedTables(existing.project_id);
    const now = Date.now();
    const redactedError = redactSensitiveText(errorMessage).slice(0, 1000);
    const durationMs = existing.started_at
      ? Math.max(0, now - existing.started_at)
      : 0;
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE ${t.botTurns}
           SET status = 'failed',
               outcome = 'failed',
               error_message = ?,
               duration_ms = ?,
               ended_at = COALESCE(ended_at, ?),
               updated_at = ?
           WHERE id = ? AND status IN ('queued', 'running')`,
        )
        .run(redactedError, durationMs, now, now, turnId);
      if (existing.trigger_delivery_id) {
        this.db
          .prepare(
            `UPDATE ${t.orgDeliveries}
             SET status = 'held', held_reason = 'bot_turn_failed', wake_requested = 0, updated_at = ?
             WHERE id = ? AND status = 'unread'`,
          )
          .run(now, existing.trigger_delivery_id);
      }
    })();
    const resolvedMissionId =
      existing.mission_id ??
      this.resolveTurnMissionId({
        projectId: existing.project_id,
        threadId: existing.thread_id,
        itemId: existing.trigger_item_id,
        ticketId: existing.trigger_ticket_id,
        triggerMessageId: existing.trigger_message_id,
      });
    this.settleUnboundOpenMissionOnTurnEnd(
      existing.project_id,
      resolvedMissionId,
      existing.thread_id,
      existing.started_at ?? existing.created_at,
      "failed",
      now,
    );
    const updatedRow = this.getTurnRow(turnId);
    if (!updatedRow) return null;
    const failedTurn = mapBotTurnRow(updatedRow);
    this.options.onTurnUpdated?.(failedTurn);
    return failedTurn;
  }

  private getTurnRow(turnId: string): BotTurnRow | undefined {
    const query = (table: string) =>
      this.db
        .prepare(
          `SELECT bt.*,
                  m.display_name AS member_display_name,
                  bm.display_name AS behalf_display_name
           FROM ${table} bt
           LEFT JOIN members m ON m.id = bt.member_id
           LEFT JOIN members bm ON bm.id = bt.on_behalf_of_member_id
           WHERE bt.id = ?
           LIMIT 1`,
        )
        .get(turnId) as BotTurnRow | undefined;
    return query("bot_turns") ?? query("studio_global_bot_turns");
  }

  getTurnDetail(projectId: string, turnId: string): BotTurn | null {
    const row = this.getTurnRow(turnId);
    if (!row || row.project_id !== projectId) return null;
    return mapBotTurnRow(row);
  }

  listProjectTurns(projectId: string, limit = 50): BotTurn[] {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT bt.*,
                m.display_name AS member_display_name,
                bm.display_name AS behalf_display_name
         FROM ${t.botTurns} bt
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
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT bt.*,
                m.display_name AS member_display_name,
                bm.display_name AS behalf_display_name
         FROM ${t.botTurns} bt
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
    const t = getOrgScopedTables(projectId);
    const scoped = this.db
      .prepare(
        `SELECT project_id, member_id, is_paused, paused_reason,
                consecutive_empty_turns, last_turn_at, updated_at
         FROM ${t.memberRuntimeState}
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
    const t = getOrgScopedTables(projectId);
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
          `INSERT INTO ${t.memberRuntimeState} (
             project_id, member_id, is_paused, paused_reason,
             consecutive_empty_turns, last_turn_at, updated_at
           ) VALUES (?, ?, ?, ?, 0, NULL, ?)
           ON CONFLICT(project_id, member_id) DO UPDATE SET
             is_paused = excluded.is_paused,
             paused_reason = excluded.paused_reason,
             consecutive_empty_turns = CASE WHEN excluded.is_paused = 0 THEN 0 ELSE ${t.memberRuntimeState}.consecutive_empty_turns END,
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
    const t = getOrgScopedTables(projectId);
    const cfg = this.orgGuardrailService.getEffectiveConfig(projectId);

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

    const scopes = [
      { turns: "bot_turns", deliveries: "org_deliveries" },
      { turns: "studio_global_bot_turns", deliveries: "studio_global_org_deliveries" },
    ] as const;

    this.db.transaction(() => {
      for (const s of scopes) {
        const runningRows = this.db
          .prepare(
            `SELECT id, trigger_delivery_id
             FROM ${s.turns}
             WHERE status = 'running'`,
          )
          .all() as Array<{ id: string; trigger_delivery_id: string | null }>;

        if (runningRows.length > 0) {
          const failTurnStmt = this.db.prepare(
            `UPDATE ${s.turns}
             SET status = 'failed',
                 outcome = 'failed',
                 error_message = 'Interrupted by server restart',
                 duration_ms = CASE WHEN started_at IS NOT NULL THEN MAX(0, ? - started_at) ELSE 0 END,
                 ended_at = ?,
                 updated_at = ?
             WHERE id = ? AND status = 'running'`,
          );
          const holdDeliveryStmt = this.db.prepare(
            `UPDATE ${s.deliveries}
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
             FROM ${s.turns} bt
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
    const t = getOrgScopedTables(input.projectId);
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
          `SELECT * FROM ${t.botTurns}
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
    const check = (() => {
      if (!this.orgSettingsService.isFeatureEnabled("org_multi_bot_v1") && !isDirector) {
        return {
          allowed: false,
          heldReason: "multi_bot_disabled",
          shouldEscalate: false,
        };
      }
      if (projectRuntime.isPaused) {
        return {
          allowed: false,
          heldReason: "bot_paused",
          shouldEscalate: false,
          detail: {
            pausedReason: projectRuntime.pausedReason,
            scope: projectRuntime.source,
          },
        };
      }
      if (input.bypassDynamicGroupMessageCap && input.threadId) {
        const dynRow = this.db
          .prepare(
            `SELECT is_dynamic_group, group_status, mission_id
             FROM ${t.orgThreads}
             WHERE project_id = ? AND id = ?
             LIMIT 1`,
          )
          .get(input.projectId, input.threadId) as
          | { is_dynamic_group?: number; group_status?: string; mission_id?: string | null }
          | undefined;
        if (dynRow && dynRow.is_dynamic_group === 1 && dynRow.group_status !== "active") {
          return {
            allowed: false,
            heldReason: "dynamic_group_concluded",
            shouldEscalate: false,
            detail: {
              threadId: input.threadId,
              groupStatus: dynRow.group_status ?? "concluded",
              missionId: dynRow.mission_id ?? null,
            },
          };
        }
        return this.orgGuardrailService.checkPreTurnGuardrails({
          projectId: input.projectId,
          memberId: input.memberId,
          hopCount,
          threadId: null,
          isDirector,
          triggerKind: input.triggerKind,
          triggerSenderKind: input.triggerSenderKind ?? null,
          bypassBudgetGuardrail: true,
          now,
        });
      }
      return this.orgGuardrailService.checkPreTurnGuardrails({
        projectId: input.projectId,
        memberId: input.memberId,
        hopCount,
        threadId: input.threadId ?? null,
        isDirector,
        triggerKind: input.triggerKind,
        triggerSenderKind: input.triggerSenderKind ?? null,
        bypassBudgetGuardrail: input.bypassBudgetGuardrail === true,
        now,
      });
    })();

    const turnId = newId("bturn");
    const status: BotTurn["status"] = check.allowed ? "queued" : "held";
    const outcome: BotTurnOutcome = check.allowed ? "pending" : "held";
    const resolvedMissionId = this.resolveTurnMissionId({
      projectId: input.projectId,
      explicitMissionId: input.missionId,
      threadId: input.threadId,
      itemId: input.triggerItemId,
      ticketId: input.triggerTicketId,
      triggerMessageId: input.triggerMessageId,
    });

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO ${t.botTurns} (
             id, project_id, member_id, trigger_kind, trigger_message_id, trigger_delivery_id,
             trigger_item_id, trigger_ticket_id, thread_id, on_behalf_of_member_id, on_behalf_of_user_id,
             idempotency_key, hop_count, status, outcome, held_reason,
             provider_id, model_id, model_effort, driver_name, read_scope_tier, model_tier, mission_id,
             input_snapshot_json, context_refs_json, actions_json, output_text,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', '', ?, ?)`,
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
          input.desiredModelTier ?? null,
          resolvedMissionId,
          stringifyJson({
            ...(input.extraSnapshot ?? {}),
            manualPrompt: input.manualPrompt ?? null,
            guardrailDetail: check.detail ?? null,
            missionId: resolvedMissionId,
            ...(input.desiredModelTier ? { desiredModelTier: input.desiredModelTier } : {}),
          }),
          now,
          now,
        );

      if (!check.allowed) {
        if (input.triggerDeliveryId) {
          this.db
            .prepare(
              `UPDATE ${t.orgDeliveries}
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
    if (!check.allowed) {
      this.settleUnboundOpenMissionOnTurnEnd(
        input.projectId,
        resolvedMissionId,
        input.threadId ?? null,
        now,
        "held",
        now,
      );
    }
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
          {
            mode: "blocked",
            turnId,
            triggerMessageId: input.triggerMessageId ?? null,
          },
        );
      }
      if (check.detail?.requiresDirectorClosure === true) {
        const cappedThreadId =
          (typeof check.detail.threadId === "string" ? check.detail.threadId : null) ??
          input.threadId ??
          null;
        if (cappedThreadId) {
          this.scheduleDirectorGroupClosureTurn(input.projectId, cappedThreadId, check.detail);
        }
      }
      return { turn, deduplicated: false, held: true };
    }

    if ("warning" in check && check.warning) {
      const warnDetail = check.warning.detail;
      const warnEval = this.orgGuardrailService.shouldEmitBudgetSoftWarning({
        projectId: input.projectId,
        memberId: input.memberId,
        detail: warnDetail,
        now,
      });
      if (warnEval.emit) {
        const enrichedDetail = {
          ...warnDetail,
          tierPct: warnEval.tierPct,
          ratioPct: warnEval.ratioPct,
        };
        const botName = this.resolveMemberDisplayName(input.memberId);
        this.orgGuardrailService.recordEvent({
          projectId: input.projectId,
          memberId: input.memberId,
          turnId,
          threadId: input.threadId ?? null,
          messageId: input.triggerMessageId ?? null,
          workItemId: input.triggerItemId ?? null,
          guardrailCode: "budget_exceeded_warning",
          severity: "warning",
          summary: `${botName}今日用量已达上限 ${warnEval.tierPct}%（软提醒，未阻断人类对话）`,
          detail: enrichedDetail,
        });
        this.escalateGuardrailToHuman(
          input.projectId,
          input.memberId,
          input.threadId ?? null,
          input.triggerItemId ?? null,
          check.warning.code,
          enrichedDetail,
          {
            mode: "soft_warning",
            turnId,
            triggerMessageId: input.triggerMessageId ?? null,
          },
        );
      }
    }

    return { turn, deduplicated: false, held: false };
  }

  private scheduleDirectorGroupClosureTurn(
    projectId: string,
    threadId: string,
    detail?: Record<string, unknown>,
  ): BotTurn | null {
    const t = getOrgScopedTables(projectId);
    const dynRow = this.db
      .prepare(
        `SELECT id, title, is_dynamic_group, group_status, mission_id
         FROM ${t.orgThreads}
         WHERE project_id = ? AND id = ?
         LIMIT 1`,
      )
      .get(projectId, threadId) as
      | {
          id: string;
          title: string;
          is_dynamic_group?: number;
          group_status?: string;
          mission_id?: string | null;
        }
      | undefined;
    if (!dynRow || dynRow.is_dynamic_group !== 1 || dynRow.group_status !== "active") {
      return null;
    }
    const director = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.enabled && m.orgRole === "director" && isBotMemberKind(m.kind));
    if (!director) return null;

    const policy = this.residentSessionService.getEffectiveRuntimePolicy(projectId);
    const maxMsgs =
      typeof detail?.maxMessages === "number" ? detail.maxMessages : policy.maxGroupMessagesPerDynamicGroup;
    try {
      const scheduled = this.scheduleBotTurn({
        projectId,
        memberId: director.memberId,
        triggerKind: "system",
        threadId,
        missionId: dynRow.mission_id ?? null,
        idempotencyKey: `close-group:${threadId}`,
        hopCount: 0,
        desiredModelTier: policy.complexDecisionTier,
        bypassDynamicGroupMessageCap: true,
        bypassBudgetGuardrail: true,
        manualPrompt: [
          `## 动态协作群消息已达上限（${maxMsgs} 条），请执行终态拍板与归档`,
          `- 群聊线程：${dynRow.title} (threadId=${threadId})`,
          `- 请基于现有讨论形成最终结论（<= 300 字），并立即调用 \`org_conclude_group\`（\`threadId: "${threadId}"\`, \`archive: true\`）收口归档。`,
        ].join("\n"),
        extraSnapshot: {
          requiresDirectorClosure: true,
          cappedThreadId: threadId,
        },
      });
      return scheduled.turn;
    } catch {
      return null;
    }
  }

  private resolveMemberDisplayName(memberId: string): string {
    const row = this.db
      .prepare("SELECT display_name FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as { display_name?: string | null } | undefined;
    const name = row?.display_name?.trim();
    return name || "机器人";
  }

  private formatGuardrailTokensZh(val: number): string {
    if (!Number.isFinite(val) || val <= 0) return "0";
    if (val >= 10_000) {
      const wan = val / 10_000;
      return `${Number.isInteger(wan) ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "")} 万`;
    }
    if (val >= 1_000) {
      return `${(val / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    }
    return String(Math.round(val));
  }

  private formatGuardrailAlertContent(
    botDisplayName: string,
    reason: string,
    detail: Record<string, unknown> | undefined,
    mode: "blocked" | "soft_warning",
  ): { subject: string; bodyMd: string } {
    const kind = typeof detail?.kind === "string" ? detail.kind : null;
    const used = typeof detail?.used === "number" && Number.isFinite(detail.used) ? detail.used : null;
    const limit = typeof detail?.limit === "number" && Number.isFinite(detail.limit) ? detail.limit : null;

    if (reason === "budget_exceeded" && kind === "bot_daily_tokens" && used !== null && limit !== null) {
      const usageText = `${this.formatGuardrailTokensZh(used)} / ${this.formatGuardrailTokensZh(limit)} Token`;
      return mode === "soft_warning"
        ? {
            subject: "预算提醒 · 每日 Token",
            bodyMd: `${botDisplayName}今日有效用量已达 ${usageText}（本次人类对话已正常放行，后台自动回合将受限）。`,
          }
        : {
            subject: "预算护栏 · 每日 Token",
            bodyMd: `${botDisplayName}今日有效用量已达 ${usageText}，已暂停后台自动回合（不影响你主动发消息）。`,
          };
    }

    if (
      reason === "budget_exceeded" &&
      (kind === "bot_daily_usd" || kind === "project_daily_usd") &&
      used !== null &&
      limit !== null
    ) {
      const scopeLabel = kind === "project_daily_usd" ? "项目今日" : `${botDisplayName}今日`;
      const usageText = `$${used.toFixed(2)} / $${limit.toFixed(2)}`;
      return mode === "soft_warning"
        ? {
            subject: "预算提醒 · 每日额度",
            bodyMd: `${scopeLabel}开销已达 ${usageText}（本次人类对话已正常放行，后台自动回合将受限）。`,
          }
        : {
            subject: "预算护栏 · 每日额度",
            bodyMd: `${scopeLabel}开销已达 ${usageText}，已暂停后台自动回合（不影响你主动发消息）。`,
          };
    }

    if (reason === "consecutive_empty_turns") {
      return {
        subject: "协作护栏 · 自动暂停",
        bodyMd: `${botDisplayName}连续出现空回合，已自动暂停等待检查。`,
      };
    }

    if (reason === "hop_limit" || reason === "thread_bot_roundtrip_limit") {
      return {
        subject: "协作护栏 · 防循环",
        bodyMd: `本线程中${botDisplayName}连续机器人回合达到上限，已暂停本轮自动续聊（不影响其他线程或你主动发消息）。`,
      };
    }

    return mode === "soft_warning"
      ? {
          subject: "预算提醒",
          bodyMd: `${botDisplayName}今日用量已接近或超过设定上限（本次人类对话已正常放行）。`,
        }
      : {
          subject: "协作护栏提醒",
          bodyMd: `${botDisplayName}触发安全护栏，已暂停后台自动回合等待处理。`,
        };
  }

  private escalateGuardrailToHuman(
    projectId: string,
    botMemberId: string,
    threadId: string | null,
    workItemId: string | null,
    reason: string,
    detail?: Record<string, unknown>,
    opts?: {
      mode?: "blocked" | "soft_warning";
      turnId?: string | null;
      triggerMessageId?: string | null;
    },
  ): void {
    const human = this.orgGraphService.findNearestHumanEscalationTarget(projectId, botMemberId);
    if (!human) return;
    const mode = opts?.mode ?? "blocked";
    const botDisplayName = this.resolveMemberDisplayName(botMemberId);
    const { subject, bodyMd } = this.formatGuardrailAlertContent(
      botDisplayName,
      reason,
      detail,
      mode,
    );
    const kind = typeof detail?.kind === "string" ? detail.kind : reason;
    const tierPct = typeof detail?.tierPct === "number" ? detail.tierPct : 100;
    const d = new Date();
    const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const idempotencyKey =
      mode === "soft_warning"
        ? `guardrail-warn:${botMemberId}:${kind}:${tierPct}:${dayKey}`
        : `escalation:${botMemberId}:${reason}:${threadId ?? "home"}:${Math.floor(Date.now() / 60_000)}`;
    const targetThreadId =
      threadId ?? this.orgMessageBus.ensureHomeThread(projectId, botMemberId, "升级告警").id;
    try {
      this.orgMessageBus.postMessage(
        projectId,
        targetThreadId,
        {
          msgType: "escalation",
          subject,
          bodyMd,
          workItemId: workItemId ?? undefined,
          recipientMemberIds: [human.memberId],
          payload: {
            cardKind: "guardrail_alert",
            botMemberId,
            botDisplayName,
            guardrailReason: reason,
            severity: mode === "soft_warning" ? "warning" : "critical",
            mode,
            detail: detail ?? {},
            ...(opts?.turnId ? { turnId: opts.turnId } : {}),
            ...(opts?.triggerMessageId ? { triggerMessageId: opts.triggerMessageId } : {}),
          },
          idempotencyKey,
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

    const t = getOrgScopedTables(initial.project_id);
    if (!this.pool.tryAcquire(initial.project_id, initial.member_id)) {
      throw new EffectLaterError(150, `BotTurnPool busy for ${initial.member_id}`);
    }

    const startedAt = Date.now();
    const diag = getDefaultLocalDiagnosticLogger();
    const turnTraceId = createTraceId();
    const turnSpan = diag.startSpan({
      domain: "orchestrator",
      event: "turn.start",
      level: "info",
      emitStart: true,
      traceId: turnTraceId,
      projectId: initial.project_id,
      workItemId: initial.trigger_item_id ?? undefined,
      ticketId: initial.trigger_ticket_id ?? undefined,
      turnId,
      memberId: initial.member_id,
      payload: {
        triggerKind: initial.trigger_kind,
        threadId: initial.thread_id ?? null,
        missionId: initial.mission_id ?? null,
      },
    });
    const actions: BotTurnActionRecord[] = [];
    let callCounter = 0;
    let mcpToken: string | null = null;
    let turnReplyPolicy: BotReplyPolicy | undefined;
    let turnReplyScenario: string | undefined;
    let turnMissionId: string | null = initial.mission_id ?? null;
    const streamFlushIntervalMs = Math.max(0, this.options.streamFlushIntervalMs ?? 60);
    const toolStatusDelayMs = Math.max(0, this.options.toolStatusDelayMs ?? 1500);
    let deltaSeq = 0;
    let rawDeltaBuffer = "";
    let streamedPrefixResolved = false;
    let emittedAnyDeltaText = false;
    let toolStatusEmitted = false;
    let deltaDisposed = false;
    let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;
    let toolStatusTimer: ReturnType<typeof setTimeout> | null = null;
    const emitTurnDelta = (
      partial: Pick<BotTurnDeltaEvent, "kind" | "textDelta" | "activityPhase" | "toolLabel">,
    ): void => {
      if (deltaDisposed || !this.options.onTurnDelta) return;
      this.options.onTurnDelta({
        type: "bot_turn.delta",
        projectId: initial.project_id,
        memberId: initial.member_id,
        turnId,
        threadId: initial.thread_id ?? null,
        seq: deltaSeq++,
        ts: Date.now(),
        ...partial,
      });
    };
    const clearToolStatusTimer = (): void => {
      if (toolStatusTimer) {
        clearTimeout(toolStatusTimer);
        toolStatusTimer = null;
      }
    };
    const emitTextChunks = (rawText: string): void => {
      if (!rawText) return;
      const safe = redactSensitiveText(rawText);
      if (!safe) return;
      for (let i = 0; i < safe.length; i += 4096) {
        const piece = safe.slice(i, i + 4096);
        if (!piece) continue;
        emittedAnyDeltaText = true;
        emitTurnDelta({ kind: "text", textDelta: piece });
      }
    };
    const flushDeltaBuffer = (forceRelease = false): void => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      if (!rawDeltaBuffer) return;
      if (streamedPrefixResolved) {
        const out = rawDeltaBuffer;
        rawDeltaBuffer = "";
        emitTextChunks(out);
        return;
      }
      if (forceRelease) {
        streamedPrefixResolved = true;
        const out = rawDeltaBuffer;
        rawDeltaBuffer = "";
        if (!isNoReplyResponse(out)) {
          emitTextChunks(out);
        }
        return;
      }
      const trimmed = rawDeltaBuffer.trimStart();
      if (!trimmed) {
        if (rawDeltaBuffer.length <= 12) return;
        streamedPrefixResolved = true;
        const out = rawDeltaBuffer;
        rawDeltaBuffer = "";
        emitTextChunks(out);
        return;
      }
      const upper = trimmed.toUpperCase();
      if (
        trimmed.length <= 12 &&
        ("NO_REPLY".startsWith(upper) || upper.startsWith("NO_REPLY"))
      ) {
        return;
      }
      streamedPrefixResolved = true;
      const out = rawDeltaBuffer;
      rawDeltaBuffer = "";
      if (!isNoReplyResponse(out)) {
        emitTextChunks(out);
      }
    };
    const resetDeltaStream = (): void => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      clearToolStatusTimer();
      rawDeltaBuffer = "";
      streamedPrefixResolved = false;
      toolStatusEmitted = false;
      if (emittedAnyDeltaText) {
        emittedAnyDeltaText = false;
        emitTurnDelta({ kind: "reset" });
      }
    };
    const disposeDeltaStream = (): void => {
      deltaDisposed = true;
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      clearToolStatusTimer();
    };
    const handleDriverUpdate = (ev: DriverUpdateEvent): void => {
      if (deltaDisposed || !ev) return;
      if (ev.type === "agent_message_chunk" && typeof ev.text === "string" && ev.text.length > 0) {
        clearToolStatusTimer();
        rawDeltaBuffer += ev.text;
        if (!deltaFlushTimer) {
          deltaFlushTimer = setTimeout(() => {
            deltaFlushTimer = null;
            flushDeltaBuffer(false);
          }, streamFlushIntervalMs);
        }
        return;
      }
      if (ev.type === "tool_call") {
        if (!toolStatusEmitted && !toolStatusTimer) {
          toolStatusTimer = setTimeout(() => {
            toolStatusTimer = null;
            if (deltaDisposed || toolStatusEmitted) return;
            toolStatusEmitted = true;
            emitTurnDelta({
              kind: "status",
              activityPhase: "tool",
              toolLabel: "正在查阅…",
            });
          }, toolStatusDelayMs);
        }
        return;
      }
      if (ev.type === "tool_call_update") {
        const rawStatus =
          ev.raw && typeof ev.raw === "object"
            ? (ev.raw as Record<string, unknown>).status
            : undefined;
        if (
          rawStatus === "completed" ||
          rawStatus === "failed" ||
          rawStatus === "error" ||
          rawStatus === "cancelled"
        ) {
          clearToolStatusTimer();
        }
      }
    };

    return runWithDiagContext(
      {
        traceId: turnTraceId,
        spanId: turnSpan.spanId,
        projectId: initial.project_id,
        workItemId: initial.trigger_item_id ?? undefined,
        ticketId: initial.trigger_ticket_id ?? undefined,
        turnId,
        memberId: initial.member_id,
      },
      async () => {
    try {
      // Dynamic group termination guard before executing or consuming any tokens
      if (initial.thread_id) {
        const dynRow = this.db
          .prepare(
            `SELECT is_dynamic_group, group_status, mission_id
             FROM ${t.orgThreads}
             WHERE project_id = ? AND id = ?
             LIMIT 1`,
          )
          .get(initial.project_id, initial.thread_id) as
          | { is_dynamic_group?: number; group_status?: string; mission_id?: string | null }
          | undefined;
        if (dynRow && dynRow.is_dynamic_group === 1 && dynRow.group_status !== "active") {
          const endedAt = Date.now();
          this.db.transaction(() => {
            this.db
              .prepare(
                `UPDATE ${t.botTurns}
                 SET status = 'held', outcome = 'held', held_reason = 'dynamic_group_concluded',
                     duration_ms = ?, ended_at = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(Math.max(0, endedAt - startedAt), endedAt, endedAt, turnId);
            if (initial.trigger_delivery_id) {
              this.db
                .prepare(
                  `UPDATE ${t.orgDeliveries}
                   SET status = 'held', held_reason = 'dynamic_group_concluded', wake_requested = 0, updated_at = ?
                   WHERE id = ?`,
                )
                .run(endedAt, initial.trigger_delivery_id);
            }
            this.orgGuardrailService.recordEvent({
              projectId: initial.project_id,
              memberId: initial.member_id,
              turnId,
              threadId: initial.thread_id,
              messageId: initial.trigger_message_id,
              workItemId: initial.trigger_item_id,
              guardrailCode: "dynamic_group_concluded",
              severity: "info",
              summary: "动态协作群已结案或归档，跳过执行以节省 Token",
              detail: {
                groupStatus: dynRow.group_status ?? "concluded",
                missionId: dynRow.mission_id ?? null,
              },
            });
          })();
          const heldMissionId =
            initial.mission_id ??
            this.resolveTurnMissionId({
              projectId: initial.project_id,
              threadId: initial.thread_id,
              itemId: initial.trigger_item_id,
              ticketId: initial.trigger_ticket_id,
              triggerMessageId: initial.trigger_message_id,
            });
          this.settleUnboundOpenMissionOnTurnEnd(
            initial.project_id,
            heldMissionId,
            initial.thread_id,
            startedAt,
            "held",
            endedAt,
          );
          const heldTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
          this.options.onTurnUpdated?.(heldTurn);
          return heldTurn;
        }
      }

      this.db
        .prepare(
          `UPDATE ${t.botTurns} SET status = 'running', started_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(startedAt, startedAt, turnId);
      const runningTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
      this.options.onTurnUpdated?.(runningTurn);
      logRuntimeEvent("info", "bot.turn", "started", {
        projectId: initial.project_id,
        memberId: initial.member_id,
        turnId,
        triggerKind: initial.trigger_kind,
        threadId: initial.thread_id ?? null,
        missionId: initial.mission_id ?? null,
      });

      const savedSnapshot = parseJson<{
        manualPrompt?: string | null;
        desiredModelTier?: RuntimeModelTier | null;
        missionSummaryClosure?: {
          missionId: string;
          finalStatus: "completed" | "blocked";
          targetThreadId: string | null;
        } | null;
      }>(initial.input_snapshot_json ?? "{}", {});
      const runtimePolicy = this.residentSessionService.getEffectiveRuntimePolicy(
        initial.project_id,
      );
      let residentSession = this.residentSessionService.getOrCreateResidentSession(
        initial.project_id,
        initial.member_id,
        startedAt,
      );
      let latestCheckpoint = this.residentSessionService.getLatestMindCheckpoint(
        initial.project_id,
        initial.member_id,
      );
      const preCompact = this.residentSessionService.shouldCompactCheckpoint(
        residentSession,
        runtimePolicy,
      );
      let forceFreshSession = residentSession.status === "rotating";
      if (preCompact.shouldCompact && residentSession.status !== "rotating") {
        latestCheckpoint = this.residentSessionService.writeMindCheckpoint({
          projectId: initial.project_id,
          memberId: initial.member_id,
          summaryMd: `自动旋转检查点（原因：${preCompact.reason}，累计轮数：${residentSession.turnCount}，估算上下文：${residentSession.approxContextTokens} tokens）。`,
          coveredUntilCursor: residentSession.lastEventCursor,
          ledgerHash: residentSession.lastLedgerHash,
          now: startedAt,
        });
        residentSession =
          this.residentSessionService.getResidentSession(initial.project_id, initial.member_id) ??
          residentSession;
        forceFreshSession = true;
      }

      const coldAssembled = this.readGateway.assembleBotTurnContext({
        projectId: initial.project_id,
        memberId: initial.member_id,
        triggerKind: initial.trigger_kind,
        triggerMessageId: initial.trigger_message_id,
        triggerItemId: initial.trigger_item_id,
        triggerTicketId: initial.trigger_ticket_id,
        threadId: initial.thread_id,
        onBehalfOfMemberId: initial.on_behalf_of_member_id,
        manualPrompt: savedSnapshot.manualPrompt ?? null,
        warmSessionReused: false,
        residentSession,
        latestCheckpoint,
        runtimePolicy,
      });
      const canTryWarm =
        !forceFreshSession &&
        Boolean(residentSession.driverSessionId) &&
        residentSession.status !== "rotating";
      const warmAssembled = canTryWarm
        ? this.readGateway.assembleBotTurnContext({
            projectId: initial.project_id,
            memberId: initial.member_id,
            triggerKind: initial.trigger_kind,
            triggerMessageId: initial.trigger_message_id,
            triggerItemId: initial.trigger_item_id,
            triggerTicketId: initial.trigger_ticket_id,
            threadId: initial.thread_id,
            onBehalfOfMemberId: initial.on_behalf_of_member_id,
            manualPrompt: savedSnapshot.manualPrompt ?? null,
            warmSessionReused: true,
            residentSession,
            latestCheckpoint,
            runtimePolicy,
          })
        : null;
      const triggerIsPrivateDm = Boolean(coldAssembled.inputSnapshot.triggerIsPrivateDm);
      turnReplyPolicy = coldAssembled.replyPolicy;
      turnReplyScenario = coldAssembled.replyScenario;
      const contextRefs: BotTurnContextRef[] = [...coldAssembled.contextRefs];
      let activeTurnMissionId =
        initial.mission_id ??
        this.resolveTurnMissionId({
          projectId: initial.project_id,
          threadId: initial.thread_id,
          itemId: initial.trigger_item_id,
          ticketId: initial.trigger_ticket_id,
          triggerMessageId: initial.trigger_message_id,
        });
      turnMissionId = activeTurnMissionId;
      const ensureActiveMission = (titleHint: string): string | null => {
        if (t.isGlobal) return null;
        if (activeTurnMissionId) {
          this.missionService.markMissionInProgressIfOpen(
            initial.project_id,
            activeTurnMissionId,
          );
          return activeTurnMissionId;
        }
        const cleanTitle = titleHint.replace(/\s+/g, " ").trim().slice(0, 80) || "新任务";
        const created = this.missionService.createMission({
          projectId: initial.project_id,
          scopeKind: "project",
          originThreadId: initial.thread_id ?? null,
          originMessageId: initial.trigger_message_id ?? null,
          ownerMemberId: initial.member_id,
          requestedByUserId: initial.on_behalf_of_user_id ?? null,
          title: cleanTitle,
          originalRequestText:
            coldAssembled.triggerBodyMd || String(coldAssembled.inputSnapshot.triggerSummary ?? cleanTitle),
          status: "in_progress",
        });
        activeTurnMissionId = created.id;
        turnMissionId = created.id;
        if (initial.thread_id) {
          this.db
            .prepare(
              `UPDATE ${t.orgThreads}
               SET mission_id = ?, updated_at = ?
               WHERE id = ? AND project_id = ?`,
            )
            .run(created.id, Date.now(), initial.thread_id, initial.project_id);
        }
        this.db
          .prepare(`UPDATE ${t.botTurns} SET mission_id = ?, updated_at = ? WHERE id = ?`)
          .run(created.id, Date.now(), turnId);
        const updatedTurnRow = this.getTurnRow(turnId);
        if (updatedTurnRow) {
          this.options.onTurnUpdated?.(mapBotTurnRow(updatedTurnRow));
        }
        return created.id;
      };
      const onMissionWorkBound = (missionId: string): void => {
        this.missionService.markMissionInProgressIfOpen(initial.project_id, missionId);
      };

      const recordRef = (kind: string, id: string, label?: string) => {
        if (!contextRefs.some((r) => r.kind === kind && r.id === id)) {
          contextRefs.push({ kind, id, ...(label ? { label } : {}) });
        }
      };

      this.activeRecorders.set(turnId, {
        recordAction: (rec) => actions.push(rec),
        recordRef,
        nextCallIndex: () => callCounter++,
        getMissionId: () => activeTurnMissionId,
        turnSpan,
        ensureActiveMission,
        onMissionWorkBound,
        replyPolicy: coldAssembled.replyPolicy,
      });

      const callTool = async (toolName: string, args: Record<string, unknown>) => {
        const idx = callCounter++;
        const toolSpan = turnSpan.child({
          domain: "orchestrator",
          event: "turn.tool_call",
          level: "debug",
          projectId: initial.project_id,
          workItemId: initial.trigger_item_id ?? undefined,
          ticketId: initial.trigger_ticket_id ?? undefined,
          turnId,
          memberId: initial.member_id,
          payload: {
            toolName,
            argsSummary: redactSensitiveValue(args),
          },
        });
        try {
          const out = await runWithDiagContext(
            {
              traceId: toolSpan.traceId ?? turnTraceId,
              spanId: toolSpan.spanId,
              projectId: initial.project_id,
              workItemId: initial.trigger_item_id ?? undefined,
              ticketId: initial.trigger_ticket_id ?? undefined,
              turnId,
              memberId: initial.member_id,
            },
            () =>
              this.gsorgExecutor.execute(
                {
                  projectId: initial.project_id,
                  memberId: initial.member_id,
                  botTurnId: turnId,
                  onBehalfOfMemberId: initial.on_behalf_of_member_id,
                  onBehalfOfUserId: initial.on_behalf_of_user_id,
                  readScopeTier: coldAssembled.readScopeTier,
                  triggerThreadId: initial.thread_id,
                  triggerMessageId: initial.trigger_message_id,
                  triggerIsPrivateDm,
                  hopCount: initial.hop_count,
                  callIndex: idx,
                  missionId: activeTurnMissionId,
                  replyPolicy: coldAssembled.replyPolicy,
                  ensureActiveMission,
                  onMissionWorkBound,
                  onActionRecorded: (rec) => actions.push(rec),
                  onContextRefRead: recordRef,
                },
                toolName,
                args,
              ),
          );
          toolSpan.end({ payload: { toolName, status: "ok" } });
          return out;
        } catch (toolErr) {
          toolSpan.fail(toolErr, { payload: { toolName, status: "error" } });
          throw toolErr;
        }
      };

      const availableTools = getAllowedGsorgToolNames(coldAssembled.readScopeTier, {
        autonomy: coldAssembled.botAutonomy,
        includeWorkItemReviewTools: true,
        ...(typeof coldAssembled.canCreateGroup === "boolean"
          ? { canCreateGroup: coldAssembled.canCreateGroup }
          : {}),
      });
      diag.logDebug({
        domain: "orchestrator",
        event: "turn.tools_injected",
        traceId: turnTraceId,
        parentSpanId: turnSpan.spanId,
        projectId: initial.project_id,
        workItemId: initial.trigger_item_id ?? undefined,
        ticketId: initial.trigger_ticket_id ?? undefined,
        turnId,
        memberId: initial.member_id,
        payload: {
          availableTools,
          readScopeTier: coldAssembled.readScopeTier,
        },
      });

      // Issue short-lived gsorg MCP token for real ACP bot turns
      mcpToken = this.mcpGateway.issueToken({
        role: "bot",
        projectId: initial.project_id,
        memberId: initial.member_id,
        botTurnId: turnId,
        onBehalfOfMemberId: initial.on_behalf_of_member_id ?? null,
        onBehalfOfUserId: initial.on_behalf_of_user_id ?? null,
        readScopeTier: coldAssembled.readScopeTier,
        botAutonomy: coldAssembled.botAutonomy,
        canCreateGroup: coldAssembled.canCreateGroup,
        triggerThreadId: initial.thread_id ?? null,
        triggerMessageId: initial.trigger_message_id ?? null,
        triggerIsPrivateDm,
        hopCount: initial.hop_count,
        workItemId: initial.trigger_item_id ?? null,
        traceId: turnTraceId,
        rootSpanId: turnSpan.spanId,
      });
      const mcpHttpUrl = this.mcpGateway.getPort() ? this.mcpGateway.getHttpMcpUrl(mcpToken) : null;

      // Classify logical model tier & respect explicit member/project pins without overriding
      let triggerMsgType: string | null = null;
      if (initial.trigger_message_id) {
        const mt = this.db
          .prepare(`SELECT msg_type FROM ${t.orgMessages} WHERE id = ? LIMIT 1`)
          .get(initial.trigger_message_id) as { msg_type?: string } | undefined;
        triggerMsgType = mt?.msg_type ?? null;
      }
      const modelTier: RuntimeModelTier =
        savedSnapshot.desiredModelTier ??
        (initial.model_tier === "economy" ||
        initial.model_tier === "standard" ||
        initial.model_tier === "flagship"
          ? initial.model_tier
          : classifyBotTurnModelTier({
              triggerKind: initial.trigger_kind,
              triggerMsgType,
              text:
                savedSnapshot.manualPrompt ??
                String(coldAssembled.inputSnapshot.triggerSummary ?? ""),
              policy: runtimePolicy,
            }));

      const liveProfile = this.memberProfileService.getBotProfile(initial.member_id);
      const livePrefs = (liveProfile?.turnModelPrefs ?? {}) as Record<string, unknown>;
      const explicitMemberProvider =
        typeof livePrefs.providerId === "string" && livePrefs.providerId.trim()
          ? livePrefs.providerId.trim()
          : initial.provider_id?.trim() || null;
      const explicitMemberModel =
        typeof livePrefs.modelId === "string" && livePrefs.modelId.trim()
          ? livePrefs.modelId.trim()
          : initial.model_id?.trim() || null;
      const explicitMemberEffort =
        typeof livePrefs.modelEffort === "string" && livePrefs.modelEffort.trim()
          ? livePrefs.modelEffort.trim()
          : initial.model_effort?.trim() || null;

      let explicitProjectProvider: string | null = null;
      let explicitProjectModel: string | null = null;
      if (!explicitMemberModel && !t.isGlobal) {
        const pmRow = this.db
          .prepare(
            "SELECT org_role FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
          )
          .get(initial.project_id, initial.member_id) as { org_role?: string } | undefined;
        if (pmRow?.org_role === "director") {
          const pdt = this.db
            .prepare(
              "SELECT dispatcher_agent, dispatcher_model FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
            )
            .get(initial.project_id) as
            | { dispatcher_agent?: string | null; dispatcher_model?: string | null }
            | undefined;
          if (pdt?.dispatcher_model?.trim()) {
            explicitProjectProvider = pdt.dispatcher_agent?.trim() || null;
            explicitProjectModel = pdt.dispatcher_model.trim();
          }
        }
      }

      const hasExplicitPin = Boolean(explicitMemberModel || explicitProjectModel);
      const preferredProviderForTurn =
        explicitMemberProvider ?? explicitProjectProvider ?? null;
      const preferredModelForTurn =
        explicitMemberModel ?? explicitProjectModel ?? null;
      const preferredEffortForTurn = explicitMemberEffort;

      const resolvedModel = this.options.resolveBotModelTarget
        ? await this.options.resolveBotModelTarget({
            preferredProviderId: preferredProviderForTurn,
            preferredModelId: preferredModelForTurn,
            preferredEffort: preferredEffortForTurn,
            modelTier,
          })
        : null;
      if (resolvedModel && !resolvedModel.ok) {
        const endedAt = Date.now();
        const redactedDetail = redactSensitiveText(resolvedModel.detail);
        const heldSnapshot = {
          ...coldAssembled.inputSnapshot,
          missionId: activeTurnMissionId,
          reasonSummary: redactedDetail.slice(0, 300),
          replyPolicy: coldAssembled.replyPolicy,
        };
        this.db.transaction(() => {
          this.db
            .prepare(
              `UPDATE ${t.botTurns}
               SET status = 'held', outcome = 'held', held_reason = ?, error_message = ?,
                   input_snapshot_json = ?,
                   model_tier = ?, duration_ms = ?, ended_at = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(
              resolvedModel.heldReason,
              redactedDetail.slice(0, 1000),
              stringifyJson(heldSnapshot),
              modelTier,
              Math.max(0, endedAt - startedAt),
              endedAt,
              endedAt,
              turnId,
            );
          if (initial.trigger_delivery_id) {
            this.db
              .prepare(
                `UPDATE ${t.orgDeliveries}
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
            detail: { detail: redactedDetail },
          });
        })();
        this.settleUnboundOpenMissionOnTurnEnd(
          initial.project_id,
          activeTurnMissionId,
          initial.thread_id,
          startedAt,
          "held",
          endedAt,
        );
        const heldTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
        turnSpan.end({
          level: "warn",
          message: `Bot turn held: ${resolvedModel.heldReason}`,
          payload: { outcome: "held", heldReason: resolvedModel.heldReason },
        });
        this.options.onTurnUpdated?.(heldTurn);
        return heldTurn;
      }

      const effectiveProviderId = resolvedModel?.ok
        ? resolvedModel.providerId
        : preferredProviderForTurn;
      const effectiveModelId = resolvedModel?.ok
        ? resolvedModel.modelId
        : preferredModelForTurn;
      const effectiveModelEffort = resolvedModel?.ok
        ? resolvedModel.modelEffort
        : preferredEffortForTurn;

      const result = await this.botDriver.executeTurn({
        turnId,
        projectId: initial.project_id,
        memberId: initial.member_id,
        prompt: warmAssembled?.prompt ?? coldAssembled.prompt,
        coldFallbackPrompt: coldAssembled.prompt,
        savedDriverSessionId: forceFreshSession ? null : residentSession.driverSessionId,
        forceFreshSession,
        warmSessionPoolMaxEntries: runtimePolicy.warmSessionPoolMaxEntries,
        warmSessionRotationTurns: runtimePolicy.warmSessionRotationTurns,
        warmSessionMaxIdleMs: runtimePolicy.warmSessionMaxIdleMs,
        mcpContext: {
          botTurnId: turnId,
          onBehalfOfMemberId: initial.on_behalf_of_member_id ?? null,
          onBehalfOfUserId: initial.on_behalf_of_user_id ?? null,
          readScopeTier: coldAssembled.readScopeTier,
          botAutonomy: coldAssembled.botAutonomy,
          canCreateGroup: coldAssembled.canCreateGroup,
          triggerThreadId: initial.thread_id ?? null,
          triggerMessageId: initial.trigger_message_id ?? null,
          triggerIsPrivateDm,
          hopCount: initial.hop_count,
          traceId: turnTraceId,
          rootSpanId: turnSpan.spanId,
        },
        onBeforeEvict: (info) => {
          try {
            this.residentSessionService.markSessionHibernated(
              info.projectId,
              info.memberId,
              info.hibernatedAt,
            );
          } catch {
            // Non-fatal: session may belong to a deleted project/member
          }
        },
        onUpdate: handleDriverUpdate,
        providerId: effectiveProviderId,
        modelId: effectiveModelId,
        modelEffort: effectiveModelEffort,
        readScopeTier: coldAssembled.readScopeTier,
        mcpToken,
        mcpHttpUrl,
        callTool,
      });

      let outputText = (result.outputText ?? "").trim();
      let inTok = Math.max(0, Math.floor(result.inputTokens ?? 0));
      let cachedTok = Math.max(0, Math.floor(result.cachedInputTokens ?? 0));
      let outTok = Math.max(0, Math.floor(result.outputTokens ?? 0));
      let totTok = Math.max(0, Math.floor(result.totalTokens ?? inTok + outTok));
      let costUsd = Math.max(0, Number((result.estimatedCostUsd ?? 0).toFixed(6)));
      let usedMandatoryFallback = false;

      const SYSTEM_MIRRORED_CARD_KINDS = new Set([
        "progress_capsule",
        "outcome_card",
        "decision_card",
        "mission_summary",
        "explore_plan_card",
        "explore_plan",
        "guardrail_alert",
      ]);

      const findExplicitAuthoredMsgIdInDb = (
        targetThreadId: string | null | undefined,
      ): string | null => {
        if (!targetThreadId) return null;
        const rows = this.db
          .prepare(
            `SELECT id, payload_json, idempotency_key FROM ${t.orgMessages}
             WHERE project_id = ? AND thread_id = ? AND author_member_id = ?
               AND created_at >= ? AND msg_type <> 'system'
             ORDER BY created_at DESC, rowid DESC`,
          )
          .all(initial.project_id, targetThreadId, initial.member_id, startedAt) as Array<{
          id: string;
          payload_json: string | null;
          idempotency_key: string | null;
        }>;
        for (const row of rows) {
          if (row.idempotency_key?.startsWith("card:")) {
            continue;
          }
          const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
          if (payload.systemMirrored === true) {
            continue;
          }
          if (
            typeof payload.cardKind === "string" &&
            SYSTEM_MIRRORED_CARD_KINDS.has(payload.cardKind)
          ) {
            continue;
          }
          if (payload.botTurnId !== turnId) {
            continue;
          }
          return row.id;
        }
        return null;
      };

      const hasAuthoredMsgInDb = (): boolean =>
        Boolean(findExplicitAuthoredMsgIdInDb(initial.thread_id));

      let hasPostedMessageInTurn =
        actions.some(
          (a) =>
            a.ok &&
            (a.toolName === "org_send" ||
              a.toolName === "org_reply" ||
              a.toolName === "org_ask_human" ||
              a.toolName === "org_conclude_group"),
        ) || hasAuthoredMsgInDb();

      const hasWorkAction = actions.some(
        (a) =>
          a.ok &&
          (a.toolName === "org_route_ticket" ||
            a.toolName === "org_explore" ||
            a.toolName === "org_item_add" ||
            a.toolName === "org_send" ||
            a.toolName === "org_reply" ||
            a.toolName === "org_ask_human" ||
            a.toolName === "org_conclude_group"),
      );

      // At most 1 short re-prompt + deterministic polite fallback for mandatory human turns
      if (
        coldAssembled.replyPolicy === "mandatory_reply" &&
        !hasPostedMessageInTurn &&
        isNoReplyResponse(outputText) &&
        !hasWorkAction
      ) {
        const repromptPrompt = [
          "提醒：这是一条人类成员直接发给你的消息或点名提及，严禁输出 NO_REPLY。",
          "请直接用简短、自然、友好的中文回复用户（若是问候，直接打招呼并询问需要协助什么）。",
          coldAssembled.triggerBodyMd
            ? `原消息：${redactSensitiveText(coldAssembled.triggerBodyMd).slice(0, 400)}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
        try {
          resetDeltaStream();
          const repromptRes = await this.botDriver.executeTurn({
            turnId,
            projectId: initial.project_id,
            memberId: initial.member_id,
            prompt: repromptPrompt,
            coldFallbackPrompt: repromptPrompt,
            savedDriverSessionId: result.driverSessionId ?? (forceFreshSession ? null : residentSession.driverSessionId),
            forceFreshSession: false,
            warmSessionPoolMaxEntries: runtimePolicy.warmSessionPoolMaxEntries,
            warmSessionRotationTurns: runtimePolicy.warmSessionRotationTurns,
            warmSessionMaxIdleMs: runtimePolicy.warmSessionMaxIdleMs,
            mcpContext: {
              botTurnId: turnId,
              onBehalfOfMemberId: initial.on_behalf_of_member_id ?? null,
              onBehalfOfUserId: initial.on_behalf_of_user_id ?? null,
              readScopeTier: coldAssembled.readScopeTier,
              botAutonomy: coldAssembled.botAutonomy,
              canCreateGroup: coldAssembled.canCreateGroup,
              triggerThreadId: initial.thread_id ?? null,
              triggerMessageId: initial.trigger_message_id ?? null,
              triggerIsPrivateDm,
              hopCount: initial.hop_count,
              traceId: turnTraceId,
              rootSpanId: turnSpan.spanId,
            },
            onUpdate: handleDriverUpdate,
            providerId: result.providerId ?? effectiveProviderId,
            modelId: result.modelId ?? effectiveModelId,
            modelEffort: effectiveModelEffort,
            readScopeTier: coldAssembled.readScopeTier,
            mcpToken,
            mcpHttpUrl,
            callTool,
          });
          const rpIn = Math.max(0, Math.floor(repromptRes.inputTokens ?? 0));
          const rpCached = Math.max(0, Math.floor(repromptRes.cachedInputTokens ?? 0));
          const rpOut = Math.max(0, Math.floor(repromptRes.outputTokens ?? 0));
          const rpTot = Math.max(0, Math.floor(repromptRes.totalTokens ?? rpIn + rpOut));
          const rpCost = Math.max(0, Number((repromptRes.estimatedCostUsd ?? 0).toFixed(6)));
          inTok += rpIn;
          cachedTok += rpCached;
          outTok += rpOut;
          totTok += rpTot;
          costUsd = Math.max(0, Number((costUsd + rpCost).toFixed(6)));
          outputText = (repromptRes.outputText ?? "").trim();
          hasPostedMessageInTurn =
            actions.some(
              (a) =>
                a.ok &&
                (a.toolName === "org_send" ||
                  a.toolName === "org_reply" ||
                  a.toolName === "org_ask_human" ||
                  a.toolName === "org_conclude_group"),
            ) || hasAuthoredMsgInDb();
        } catch {
          // Fall through to deterministic polite fallback below
        }

        if (!hasPostedMessageInTurn && isNoReplyResponse(outputText)) {
          outputText = isGreetingOrSmalltalkMessage(coldAssembled.triggerBodyMd)
            ? "你好，我在的，请问需要我协助什么？"
            : "已收到你的消息，本轮暂未生成完整回复，请补充需求或重试。";
          usedMandatoryFallback = true;
        }
      }

      const endedAt = Date.now();
      const hasSuccessfulTool = actions.some((a) => a.ok);
      const isNoReply = isNoReplyResponse(outputText);
      const hasPostedOrActed = hasSuccessfulTool || hasPostedMessageInTurn;
      const isSilentBystanderTurn =
        isNoReply ||
        (coldAssembled.replyPolicy !== "mandatory_reply" &&
          outputText.length === 0 &&
          actions.length === 0);
      const outcome: BotTurnOutcome = hasPostedOrActed
        ? "acted"
        : isSilentBystanderTurn
          ? "no_reply"
          : outputText.length > 0
            ? "acted"
            : "empty_turn";
      const status: BotTurn["status"] = outcome === "no_reply" ? "noop" : "completed";

      const usageSource: MemberUsageSource =
        result.usageSource === "provider_actual" ? "provider_actual" : "estimated";
      const warmReused = Boolean(result.warmSessionReused);
      const effectiveAssembled = warmReused && warmAssembled ? warmAssembled : coldAssembled;
      const effectiveModelTier: RuntimeModelTier = result.modelTier ?? modelTier;
      const resolvedMissionId =
        activeTurnMissionId ??
        initial.mission_id ??
        this.resolveTurnMissionId({
          projectId: initial.project_id,
          threadId: initial.thread_id,
          itemId: initial.trigger_item_id,
          ticketId: initial.trigger_ticket_id,
          triggerMessageId: initial.trigger_message_id,
        });
      const snapshotPayload = {
        ...effectiveAssembled.inputSnapshot,
        usageSource,
        cachedInputTokens: cachedTok,
        modelTier: effectiveModelTier,
        missionId: resolvedMissionId,
        warmSessionReused: warmReused,
        explicitModelPin: hasExplicitPin,
        replyPolicy: coldAssembled.replyPolicy,
        replyScenario: coldAssembled.replyScenario,
        ...(usedMandatoryFallback ? { mandatoryFallback: true } : {}),
        ...(resolvedModel?.ok && resolvedModel.reason
          ? { reasonSummary: redactSensitiveText(resolvedModel.reason).slice(0, 300) }
          : {}),
      };

      let streakRes = { streak: 0, autoPaused: false };
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE ${t.botTurns}
             SET status = ?, outcome = ?, provider_id = ?, model_id = ?, driver_name = ?,
                 read_scope_tier = ?, input_snapshot_json = ?, context_refs_json = ?,
                 actions_json = ?, output_text = ?, input_tokens = ?, cached_input_tokens = ?,
                 output_tokens = ?, total_tokens = ?, estimated_cost_usd = ?,
                 usage_source = ?, model_tier = ?, mission_id = ?, warm_session_reused = ?,
                 tool_call_count = ?, duration_ms = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            status,
            outcome,
            result.providerId ?? effectiveProviderId,
            result.modelId ?? effectiveModelId,
            result.driverName,
            effectiveAssembled.readScopeTier,
            stringifyJson(snapshotPayload),
            stringifyJson(contextRefs),
            stringifyJson(actions),
            outputText,
            inTok,
            cachedTok,
            outTok,
            totTok,
            costUsd,
            usageSource,
            effectiveModelTier,
            resolvedMissionId,
            warmReused ? 1 : 0,
            actions.length,
            Math.max(0, endedAt - startedAt),
            endedAt,
            endedAt,
            turnId,
          );

        if (initial.trigger_delivery_id) {
          this.db
            .prepare(
              `UPDATE ${t.orgDeliveries} SET status = 'acted', acted_at = ?, updated_at = ? WHERE id = ?`,
            )
            .run(endedAt, endedAt, initial.trigger_delivery_id);
        }

        const nextApproxContextTokens = warmReused
          ? Math.max(residentSession.approxContextTokens + inTok + outTok, totTok)
          : totTok;
        const nextTurnCount = warmReused ? residentSession.turnCount + 1 : 1;
        const updatedResident = this.residentSessionService.recordTurnCompletion({
          projectId: initial.project_id,
          memberId: initial.member_id,
          driverSessionId: result.driverSessionId ?? residentSession.driverSessionId,
          providerId: result.providerId ?? effectiveProviderId,
          modelId: result.modelId ?? effectiveModelId,
          status: "active",
          lastEventCursor:
            effectiveAssembled.latestEventCursor ?? residentSession.lastEventCursor,
          lastLedgerHash: effectiveAssembled.ledgerHash ?? residentSession.lastLedgerHash,
          turnCount: nextTurnCount,
          approxContextTokens: nextApproxContextTokens,
          now: endedAt,
        });

        const postCompact = this.residentSessionService.shouldCompactCheckpoint(
          updatedResident,
          runtimePolicy,
        );
        if (postCompact.shouldCompact) {
          const compactSummary = [
            `检查点触发原因: ${postCompact.reason}`,
            outputText ? `最近回复摘要: ${outputText.slice(0, runtimePolicy.passByReferenceMaxSummaryChars)}` : "",
            actions.length > 0 ? `最近工具调用: ${actions.slice(-5).map((a) => a.toolName).join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
          this.residentSessionService.writeMindCheckpoint({
            projectId: initial.project_id,
            memberId: initial.member_id,
            summaryMd: compactSummary,
            coveredUntilCursor: updatedResident.lastEventCursor,
            ledgerHash: updatedResident.lastLedgerHash,
            now: endedAt,
          });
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
      diag.logInfo({
        domain: "tokens",
        event: "tokens.usage",
        traceId: turnTraceId,
        parentSpanId: turnSpan.spanId,
        projectId: initial.project_id,
        workItemId: initial.trigger_item_id ?? undefined,
        ticketId: initial.trigger_ticket_id ?? undefined,
        turnId,
        memberId: initial.member_id,
        tokens: {
          input: inTok,
          output: outTok,
          cached: cachedTok,
          total: totTok,
          costUsd,
        },
        payload: {
          layer: "orchestrator",
          usageSource,
          usageReported: usageSource === "provider_actual",
          providerId: result.providerId ?? effectiveProviderId,
          modelId: result.modelId ?? effectiveModelId,
        },
      });
      turnSpan.end({
        message: `Bot turn finished (${outcome})`,
        payload: {
          outcome,
          providerId: result.providerId ?? effectiveProviderId,
          modelId: result.modelId ?? effectiveModelId,
          modelTier: effectiveModelTier,
          toolCallCount: actions.length,
        },
      });
      if (resolvedMissionId) {
        this.missionService.refreshMissionUsageTotals(resolvedMissionId);
      }
      const closureMeta =
        savedSnapshot.missionSummaryClosure ??
        (resolvedMissionId && initial.idempotency_key === `mission-summary:${resolvedMissionId}`
          ? {
              missionId: resolvedMissionId,
              finalStatus: "completed" as const,
              targetThreadId: initial.thread_id ?? null,
            }
          : null);
      if (closureMeta) {
        let summaryMessageId: string | null = null;
        const targetThreadId = closureMeta.targetThreadId ?? initial.thread_id ?? null;
        if (targetThreadId) {
          const authoredMsgId = findExplicitAuthoredMsgIdInDb(targetThreadId);
          if (authoredMsgId) {
            summaryMessageId = authoredMsgId;
            flushDeltaBuffer(true);
          } else if (outputText && !isNoReply) {
            flushDeltaBuffer(true);
            try {
              const posted = this.orgMessageBus.postMessage(
                initial.project_id,
                targetThreadId,
                {
                  msgType: "report",
                  subject: `根任务收口汇报 · ${closureMeta.missionId}`.slice(0, 160),
                  bodyMd: outputText.slice(0, 4000),
                  payload: {
                    cardKind: "mission_summary",
                    missionId: closureMeta.missionId,
                    botTurnId: turnId,
                    skippedLlm: false,
                  },
                  idempotencyKey: `mission-summary-msg:${closureMeta.missionId}`,
                },
                { isSystem: true },
              );
              summaryMessageId = posted.message.id;
              diag.logInfo({
                domain: "orchestrator",
                event: "turn.debrief_delivery",
                traceId: turnTraceId,
                parentSpanId: turnSpan.spanId,
                projectId: initial.project_id,
                workItemId: initial.trigger_item_id ?? undefined,
                ticketId: initial.trigger_ticket_id ?? undefined,
                turnId,
                memberId: initial.member_id,
                payload: {
                  delivered: true,
                  channel: "mission_summary",
                  threadId: targetThreadId,
                  messageId: posted.message.id,
                  charCount: outputText.length,
                },
              });
            } catch (summaryPostErr) {
              diag.logWarn({
                domain: "orchestrator",
                event: "turn.debrief_dropped",
                traceId: turnTraceId,
                parentSpanId: turnSpan.spanId,
                projectId: initial.project_id,
                workItemId: initial.trigger_item_id ?? undefined,
                ticketId: initial.trigger_ticket_id ?? undefined,
                turnId,
                memberId: initial.member_id,
                error: summaryPostErr,
                payload: {
                  reason: "mission_summary_post_failed",
                  threadId: targetThreadId,
                  charCount: outputText.length,
                },
              });
            }
          }
        }
        this.missionService.markMissionSummaryEmitted(closureMeta.missionId, {
          summaryMessageId,
          finalStatus: closureMeta.finalStatus,
          now: endedAt,
        });
      } else {
        // Plain-text auto-post fix (outside closureMeta): never silently discard visible Bot replies
        if (isNoReply) {
          resetDeltaStream();
        } else {
          flushDeltaBuffer(true);
        }
        const effectiveReplyThreadId =
          initial.thread_id ??
          (initial.trigger_kind === "ticket_result"
            ? (() => {
                const fallbackOriginThreadId =
                  (resolvedMissionId
                    ? this.missionService.getMissionById(resolvedMissionId)?.originThreadId
                    : null) ??
                  (initial.trigger_item_id
                    ? this.workItemService.getWorkItem(
                        initial.project_id,
                        initial.trigger_item_id,
                      )?.originThreadId
                    : null) ??
                  null;
                return this.resolveMissionTargetThreadId(
                  initial.project_id,
                  fallbackOriginThreadId,
                  initial.member_id,
                );
              })()
            : null);
        if (
          effectiveReplyThreadId &&
          outputText.length > 0 &&
          !isNoReply &&
          !hasPostedMessageInTurn
        ) {
          try {
            const postedReply = this.orgMessageBus.postMessage(
              initial.project_id,
              effectiveReplyThreadId,
              {
                msgType: "chat",
                subject: "",
                bodyMd: outputText.slice(0, 8000),
                replyToMessageId: initial.trigger_message_id ?? undefined,
                payload: {
                  botTurnId: turnId,
                  triggerHopCount: initial.hop_count,
                  autoPostedPlainText: true,
                  replyPolicy: coldAssembled.replyPolicy,
                  ...(usedMandatoryFallback ? { mandatoryFallback: true } : {}),
                  ...(resolvedMissionId ? { missionId: resolvedMissionId } : {}),
                },
                idempotencyKey: `bot-turn-reply:${turnId}`,
              },
              { memberId: initial.member_id, isBot: true },
            );
            diag.logInfo({
              domain: "orchestrator",
              event: "turn.debrief_delivery",
              traceId: turnTraceId,
              parentSpanId: turnSpan.spanId,
              projectId: initial.project_id,
              workItemId: initial.trigger_item_id ?? undefined,
              ticketId: initial.trigger_ticket_id ?? undefined,
              turnId,
              memberId: initial.member_id,
              payload: {
                delivered: true,
                channel: "thread_reply",
                threadId: effectiveReplyThreadId,
                messageId: postedReply.message.id,
                charCount: outputText.length,
                triggerKind: initial.trigger_kind,
              },
            });
            logRuntimeEvent("info", "bot.turn", "completed", {
              traceId: turnTraceId,
              parentSpanId: turnSpan.spanId,
              projectId: initial.project_id,
              memberId: initial.member_id,
              turnId,
              triggerKind: initial.trigger_kind,
              threadId: effectiveReplyThreadId,
              missionId: resolvedMissionId ?? null,
              autoPosted: true,
            });
          } catch (postErr) {
            diag.logWarn({
              domain: "orchestrator",
              event: "turn.debrief_dropped",
              traceId: turnTraceId,
              parentSpanId: turnSpan.spanId,
              projectId: initial.project_id,
              workItemId: initial.trigger_item_id ?? undefined,
              ticketId: initial.trigger_ticket_id ?? undefined,
              turnId,
              memberId: initial.member_id,
              error: postErr,
              payload: {
                reason: "reply_post_failed",
                threadId: effectiveReplyThreadId,
                charCount: outputText.length,
              },
            });
            logRuntimeEvent("warn", "bot.turn", "reply_post_failed", {
              traceId: turnTraceId,
              parentSpanId: turnSpan.spanId,
              projectId: initial.project_id,
              memberId: initial.member_id,
              turnId,
              threadId: effectiveReplyThreadId,
              message: postErr instanceof Error ? postErr.message : String(postErr),
            });
          }
        } else {
          const skipReason = isNoReply
            ? "no_reply"
            : hasPostedMessageInTurn
              ? "already_posted_in_turn"
              : !effectiveReplyThreadId
                ? "missing_thread_id"
                : "empty_output";
          diag.logInfo({
            domain: "orchestrator",
            event: "turn.debrief_dropped",
            traceId: turnTraceId,
            parentSpanId: turnSpan.spanId,
            projectId: initial.project_id,
            workItemId: initial.trigger_item_id ?? undefined,
            ticketId: initial.trigger_ticket_id ?? undefined,
            turnId,
            memberId: initial.member_id,
            payload: {
              reason: skipReason,
              threadId: effectiveReplyThreadId,
              charCount: outputText.length,
              triggerKind: initial.trigger_kind,
            },
          });
          logRuntimeEvent("info", "bot.turn", "reply_skipped", {
            traceId: turnTraceId,
            parentSpanId: turnSpan.spanId,
            projectId: initial.project_id,
            memberId: initial.member_id,
            turnId,
            triggerKind: initial.trigger_kind,
            threadId: effectiveReplyThreadId,
            missionId: resolvedMissionId ?? null,
            reason: skipReason,
          });
        }
        if (resolvedMissionId) {
          try {
            this.missionService.syncMissionOperationalStatus(
              initial.project_id,
              resolvedMissionId,
              { hasRunningBotTurn: false, now: endedAt },
            );
          } catch {
            // Non-fatal
          }
        }
        this.settleUnboundOpenMissionOnTurnEnd(
          initial.project_id,
          resolvedMissionId,
          initial.thread_id,
          startedAt,
          outcome,
          endedAt,
        );
      }
      this.options.onTurnUpdated?.(doneTurn);
      return doneTurn;
    } catch (err) {
      resetDeltaStream();
      const endedAt = Date.now();
      const rawMessage = err instanceof Error ? err.message : String(err);
      const redactedMessage = redactSensitiveText(rawMessage).slice(0, 1000);
      const prevSnap = parseJson<Record<string, unknown>>(
        this.getTurnRow(turnId)?.input_snapshot_json ?? initial.input_snapshot_json ?? "{}",
        {},
      );
      const failedSnap = {
        ...prevSnap,
        ...(turnReplyPolicy ? { replyPolicy: turnReplyPolicy } : {}),
        ...(turnReplyScenario ? { replyScenario: turnReplyScenario } : {}),
        ...(turnMissionId ? { missionId: turnMissionId } : {}),
        reasonSummary: redactedMessage.slice(0, 300),
      };
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE ${t.botTurns}
             SET status = 'failed', outcome = 'failed', error_message = ?,
                 input_snapshot_json = ?,
                 actions_json = ?, tool_call_count = ?, duration_ms = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            redactedMessage,
            stringifyJson(failedSnap),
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
              `UPDATE ${t.orgDeliveries}
               SET status = 'held', held_reason = 'bot_turn_failed', wake_requested = 0, updated_at = ?
               WHERE id = ? AND status = 'unread'`,
            )
            .run(endedAt, initial.trigger_delivery_id);
        }
      })();
      const failedMissionId =
        initial.mission_id ??
        this.resolveTurnMissionId({
          projectId: initial.project_id,
          threadId: initial.thread_id,
          itemId: initial.trigger_item_id,
          ticketId: initial.trigger_ticket_id,
          triggerMessageId: initial.trigger_message_id,
        });
      this.settleUnboundOpenMissionOnTurnEnd(
        initial.project_id,
        failedMissionId,
        initial.thread_id,
        startedAt,
        "failed",
        endedAt,
      );
      const failedTurn = mapBotTurnRow(this.getTurnRow(turnId)!);
      turnSpan.fail(err, {
        message: redactedMessage,
        payload: { outcome: "failed" },
      });
      logRuntimeEvent("error", "bot.turn", "failed", {
        projectId: initial.project_id,
        memberId: initial.member_id,
        turnId,
        triggerKind: initial.trigger_kind,
        threadId: initial.thread_id ?? null,
        missionId: failedMissionId ?? null,
        message: redactedMessage,
      });
      this.options.onTurnUpdated?.(failedTurn);
      return failedTurn;
    } finally {
      disposeDeltaStream();
      this.activeRecorders.delete(turnId);
      if (mcpToken) {
        this.mcpGateway.revokeToken(mcpToken);
      }
      this.pool.release(initial.project_id, initial.member_id);
      this.options.kickEffects();
    }
      },
    );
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
      traceId?: string | null;
      rootSpanId?: string | null;
    },
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (!session.memberId || !session.botTurnId) {
      throw new Error("Bot MCP token missing memberId or botTurnId");
    }
    const recorder = this.activeRecorders.get(session.botTurnId);
    const toolSpan = recorder?.turnSpan
      ? recorder.turnSpan.child({
          domain: "orchestrator",
          event: "turn.tool_call",
          level: "debug",
          projectId: session.projectId,
          turnId: session.botTurnId,
          memberId: session.memberId,
          payload: {
            toolName,
            argsSummary: redactSensitiveValue(args),
          },
        })
      : null;
    try {
      const out = await runWithDiagContext(
        {
          traceId: toolSpan?.traceId ?? session.traceId ?? undefined,
          spanId: toolSpan?.spanId ?? session.rootSpanId ?? undefined,
          projectId: session.projectId,
          turnId: session.botTurnId,
          memberId: session.memberId,
        },
        () =>
          this.gsorgExecutor.execute(
            {
              projectId: session.projectId,
              memberId: session.memberId!,
              botTurnId: session.botTurnId!,
              onBehalfOfMemberId: session.onBehalfOfMemberId ?? null,
              onBehalfOfUserId: session.onBehalfOfUserId ?? null,
              readScopeTier: session.readScopeTier ?? "R0",
              triggerThreadId: session.triggerThreadId ?? null,
              triggerMessageId: session.triggerMessageId ?? null,
              triggerIsPrivateDm: Boolean(session.triggerIsPrivateDm),
              hopCount: session.hopCount ?? 0,
              callIndex: recorder ? recorder.nextCallIndex() : 0,
              missionId: recorder?.getMissionId() ?? null,
              replyPolicy: recorder?.replyPolicy,
              ensureActiveMission: recorder?.ensureActiveMission,
              onMissionWorkBound: recorder?.onMissionWorkBound,
              onActionRecorded: recorder ? recorder.recordAction : undefined,
              onContextRefRead: recorder ? recorder.recordRef : undefined,
            },
            toolName,
            args,
          ),
      );
      toolSpan?.end({ payload: { toolName, status: "ok" } });
      return out;
    } catch (toolErr) {
      toolSpan?.fail(toolErr, { payload: { toolName, status: "error" } });
      throw toolErr;
    }
  }

  private resolveMissionTargetThreadId(
    projectId: string,
    originThreadId: string | null,
    supervisorMemberId: string,
  ): string {
    if (originThreadId) {
      const t = getOrgScopedTables(projectId);
      const tr = this.db
        .prepare(
          `SELECT id, archived_at, is_dynamic_group, group_status
           FROM ${t.orgThreads}
           WHERE project_id = ? AND id = ?
           LIMIT 1`,
        )
        .get(projectId, originThreadId) as
        | {
            id: string;
            archived_at: number | null;
            is_dynamic_group?: number;
            group_status?: string;
          }
        | undefined;
      if (
        tr &&
        tr.archived_at === null &&
        (tr.is_dynamic_group !== 1 || tr.group_status === "active")
      ) {
        return tr.id;
      }
    }
    return this.orgMessageBus.ensureHomeThread(
      projectId,
      supervisorMemberId,
      "项目总管对话",
    ).id;
  }

  private tryHandleMissionClosure(missionId: string): {
    handled: boolean;
    missionOwnerMemberId?: string;
    skippedLlm?: boolean;
    summaryMessageId?: string | null;
    turnId?: string | null;
    reason?: string;
  } {
    const res = this.missionService.evaluateMissionClosure(missionId);
    if (!res.ready) {
      return { handled: false, reason: res.reason };
    }
    if (!res.projectId) {
      if (res.skippedLlm) {
        this.missionService.markMissionSummaryEmitted(missionId, {
          finalStatus: "completed",
        });
      }
      return {
        handled: true,
        missionOwnerMemberId: res.ownerMemberId,
        skippedLlm: res.skippedLlm,
        summaryMessageId: null,
      };
    }

    const projectMembers = this.memberTemplateService.listProjectOrgMembers(res.projectId);
    const ownerBot = projectMembers.find(
      (m) => m.memberId === res.ownerMemberId && m.enabled && isBotMemberKind(m.kind),
    );
    const directorBot = projectMembers.find(
      (m) => m.enabled && m.orgRole === "director" && isBotMemberKind(m.kind),
    );
    const supervisorBot = ownerBot ?? directorBot ?? null;
    const targetMemberId = supervisorBot?.memberId ?? res.ownerMemberId;
    const targetThreadId = this.resolveMissionTargetThreadId(
      res.projectId,
      res.originThreadId,
      targetMemberId,
    );

    if (res.skippedLlm || !supervisorBot) {
      let summaryMessageId: string | null = null;
      const bodyMd = res.summaryMd ?? res.digestMd;
      try {
        const posted = this.orgMessageBus.postMessage(
          res.projectId,
          targetThreadId,
          {
            msgType: "report",
            subject: `任务交付汇总 · ${res.mission.title}`.slice(0, 160),
            bodyMd,
            payload: {
              cardKind: "mission_summary",
              missionId,
              skippedLlm: res.skippedLlm,
              hasAnomalies: res.hasAnomalies,
            },
            idempotencyKey: `mission-summary-msg:${missionId}`,
          },
          { isSystem: true },
        );
        summaryMessageId = posted.message.id;
      } catch {
        // Non-fatal: still mark mission summary emitted below
      }
      this.missionService.markMissionSummaryEmitted(missionId, {
        summaryMessageId,
        finalStatus: res.hasAnomalies ? "blocked" : "completed",
      });
      return {
        handled: true,
        missionOwnerMemberId: res.ownerMemberId,
        skippedLlm: true,
        summaryMessageId,
      };
    }

    const scheduled = this.scheduleBotTurn({
      projectId: res.projectId,
      memberId: supervisorBot.memberId,
      triggerKind: "digest",
      threadId: targetThreadId,
      missionId,
      idempotencyKey: `mission-summary:${missionId}`,
      hopCount: 0,
      desiredModelTier: res.desiredTier ?? "standard",
      manualPrompt: [
        "请基于以下按引用汇总档案完成一次最终验收汇报（若需详情请按 ID 调用只读工具核对，严禁编造细节）：",
        "汇报规范：在主聊天中仅输出 3–5 行精炼自然中文结论（做了什么、真实门禁与验证结果、有无待关注风险）+ 引导查看正式任务交付报告；禁止粘贴长篇报告全文；禁止暴露内部编号（omsg-/wi-/tkt- 等）与英文状态枚举。",
        res.digestMd,
      ].join("\n\n"),
      extraSnapshot: {
        missionSummaryClosure: {
          missionId,
          finalStatus: res.hasAnomalies ? "blocked" : "completed",
          targetThreadId,
        },
      },
    });
    return {
      handled: true,
      missionOwnerMemberId: res.ownerMemberId,
      skippedLlm: false,
      turnId: scheduled.turn.id,
    };
  }

  /**
   * Called when a mission-linked Work Item transitions to `done | canceled | blocked`.
   * Refreshes mission usage totals and attempts atomic Level-2 closure.
   */
  onWorkItemSettledForMission(workItemId: string): void {
    const row = this.db
      .prepare(
        "SELECT id, project_id, status, lifecycle_stage, mission_id FROM work_items WHERE id = ? LIMIT 1",
      )
      .get(workItemId) as
      | {
          id: string;
          project_id: string;
          status: string;
          lifecycle_stage?: string | null;
          mission_id: string | null;
        }
      | undefined;
    if (!row || !row.mission_id) return;
    const isTerminal =
      row.status === "done" || row.status === "canceled" || row.status === "blocked";
    const isReviewing = row.lifecycle_stage === "reviewing";
    if (!isTerminal && !isReviewing) {
      return;
    }
    this.missionService.refreshMissionUsageTotals(row.mission_id);
    if (isTerminal) {
      // Run Level-2 closure FIRST so it can atomically claim awaiting_summary / emit mission_summary
      // before operational status sync marks the mission completed.
      this.tryHandleMissionClosure(row.mission_id);
    }
    this.missionService.syncMissionOperationalStatus(row.project_id, row.mission_id, {
      hasRunningBotTurn: this.hasActiveTurnForMission(row.mission_id),
    });
  }

  /**
   * Two-level closure bus entry point on ticket transitions:
   * - Runs failure circuit breaker on linked Work Item
   * - Wakes ticket's owning bot (including director) via batch quorum / immediate attention
   * - Refreshes mission cost totals and triggers atomic Level-2 mission closure when ready
   */
  onTicketResultForBot(ticketId: string): void {
    const row = this.db
      .prepare(
        `SELECT id, project_id, title, status, owner_member_id, session_purpose, item_id, mission_id, batch_id, updated_at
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
          session_purpose?: string | null;
          item_id: string | null;
          mission_id: string | null;
          batch_id: string | null;
          updated_at: number;
        }
      | undefined;
    if (!row) return;
    if (row.mission_id) {
      try {
        this.missionService.syncMissionOperationalStatus(row.project_id, row.mission_id, {
          hasRunningBotTurn: this.hasActiveTurnForMission(row.mission_id),
        });
      } catch {
        // Non-fatal: mission status sync must never break ticket callbacks
      }
    }
    if (row.session_purpose === "ad_hoc" && !row.item_id) return;

    const isWakeStatus =
      row.status === "merged" ||
      row.status === "stopped" ||
      row.status === "failed" ||
      row.status === "blocked" ||
      row.status === "merge_blocked" ||
      row.status === "waiting_human";
    if (!isWakeStatus) return;

    const linkedWorkItem = row.item_id
      ? this.workItemService.getWorkItem(row.project_id, row.item_id)
      : null;
    const projectOrgMembers = this.memberTemplateService.listProjectOrgMembers(row.project_id);
    const findEnabledMember = (id: string | null | undefined) =>
      id ? projectOrgMembers.find((m) => m.memberId === id && m.enabled) : undefined;
    const wiOwnerPm = findEnabledMember(linkedWorkItem?.ownerMemberId);
    const ticketOwnerPm = findEnabledMember(row.owner_member_id);
    // Prefer linked WorkItem owner (including paused/disabled bots so fallback runs);
    // only fall back to ticket owner bot when the WorkItem itself is human-owned.
    const useTicketOwnerFallback = Boolean(
      wiOwnerPm && !isBotMemberKind(wiOwnerPm.kind) && ticketOwnerPm && isBotMemberKind(ticketOwnerPm.kind),
    );
    const targetOwnerMemberId = useTicketOwnerFallback
      ? row.owner_member_id
      : (linkedWorkItem?.ownerMemberId ?? row.owner_member_id);
    const ownerPm = findEnabledMember(targetOwnerMemberId);
    const ownerIsBot = Boolean(ownerPm && isBotMemberKind(ownerPm.kind));
    const ownerRuntime =
      ownerIsBot && targetOwnerMemberId
        ? this.getBotProjectRuntimeState(row.project_id, targetOwnerMemberId)
        : null;
    const ownerBotIsActive = Boolean(ownerIsBot && ownerRuntime && !ownerRuntime.isPaused);

    // Check failure circuit breaker on linked Work Item (C9: wake active owner bot instead of mutating status)
    let circuitBreakerTripped: {
      tripped: boolean;
      count: number;
      threshold: number;
      fingerprint: string | null;
    } | null = null;
    if (
      (row.status === "failed" || row.status === "blocked") &&
      row.item_id &&
      targetOwnerMemberId
    ) {
      const cb = this.orgGuardrailService.checkTicketFailureCircuitBreaker(
        row.project_id,
        row.item_id,
      );
      if (cb.tripped) {
        circuitBreakerTripped = cb;
        this.orgGuardrailService.recordEvent({
          projectId: row.project_id,
          memberId: targetOwnerMemberId,
          workItemId: row.item_id,
          guardrailCode: "ticket_circuit_breaker",
          severity: "critical",
          summary: ownerBotIsActive
            ? `关联工单同指纹失败 ${cb.count} 次，已高优唤醒负责机器人决定重派/阻塞/请示人类`
            : `关联工单同指纹失败 ${cb.count} 次，且负责机器人已停用/暂停，兜底升级为 needs_you`,
          detail: { ...cb, guardrailFallback: !ownerBotIsActive },
        });
        if (!ownerBotIsActive) {
          const human = this.orgGraphService.findNearestHumanEscalationTarget(
            row.project_id,
            targetOwnerMemberId,
          );
          if (human) {
            const item = this.workItemService.getWorkItem(row.project_id, row.item_id);
            if (
              item &&
              item.status !== "needs_you" &&
              item.status !== "done" &&
              item.status !== "canceled"
            ) {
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
                  { memberId: targetOwnerMemberId },
                  { guardrailFallback: true },
                );
              } catch {
                // Item may have transitioned concurrently
              }
            }
          }
        }
      }
    }

    if (row.mission_id) {
      this.missionService.refreshMissionUsageTotals(row.mission_id);
    }

    const ownerEval = targetOwnerMemberId
      ? this.missionService.evaluateTicketSettledForOwner(ticketId)
      : ({ shouldWake: false, reason: "ticket_or_owner_missing" } as const);

    const closure = row.mission_id
      ? this.tryHandleMissionClosure(row.mission_id)
      : ({ handled: false } as const);

    // Avoid redundant Level-1 wake when Level-2 already closed/woke the same mission owner
    if (
      closure.handled &&
      !circuitBreakerTripped &&
      targetOwnerMemberId &&
      targetOwnerMemberId === closure.missionOwnerMemberId
    ) {
      return;
    }

    if (
      !closure.handled &&
      !circuitBreakerTripped &&
      "reason" in closure &&
      row.mission_id &&
      targetOwnerMemberId &&
      ownerEval.shouldWake &&
      ownerEval.mode !== "immediate_attention" &&
      (closure.reason === "already_emitted" ||
        closure.reason === "already_awaiting_summary" ||
        closure.reason === "mission_terminal")
    ) {
      const existingMission = this.missionService.getMissionById(row.mission_id);
      if (existingMission && existingMission.ownerMemberId === targetOwnerMemberId) {
        return;
      }
    }

    if ((!ownerEval.shouldWake && !circuitBreakerTripped) || !targetOwnerMemberId || !ownerBotIsActive) {
      return;
    }

    const isMultiTicketBatch =
      !circuitBreakerTripped &&
      ownerEval.shouldWake &&
      ownerEval.mode === "batch_settled" &&
      ownerEval.ticketIds.length > 1;
    const promptLines = [
      ownerEval.shouldWake
        ? ownerEval.summaryMd
        : `工单需要紧急介入 [${row.status}] ${row.id}（${row.title}）`,
      ...(circuitBreakerTripped
        ? [
            `⚠️ 熔断告警：关联任务下工单连续 ${circuitBreakerTripped.count}/${circuitBreakerTripped.threshold} 次因相同原因失败（指纹：${circuitBreakerTripped.fingerprint}）。系统未擅自改动看板状态，请你显式决策：调用 org_route_ticket 派发修复、org_update_work_item 标为 blocked，或调用 org_ask_human 请示人类 Owner。`,
          ]
        : []),
    ];
    const mission = row.mission_id ? this.missionService.getMissionById(row.mission_id) : null;
    const targetThreadId = this.resolveMissionTargetThreadId(
      row.project_id,
      mission?.originThreadId ?? linkedWorkItem?.originThreadId ?? null,
      targetOwnerMemberId,
    );
    this.scheduleBotTurn({
      projectId: row.project_id,
      memberId: targetOwnerMemberId,
      triggerKind: "ticket_result",
      threadId: targetThreadId,
      triggerTicketId: isMultiTicketBatch ? null : row.id,
      triggerItemId: isMultiTicketBatch ? null : row.item_id,
      missionId: row.mission_id ?? null,
      idempotencyKey: ownerEval.shouldWake
        ? circuitBreakerTripped
          ? `${ownerEval.idempotencyKey}:cb`
          : ownerEval.idempotencyKey
        : `ticket-result-cb:${row.id}:${row.status}:${row.updated_at}`,
      hopCount: 0,
      manualPrompt: promptLines.join("\n\n"),
      extraSnapshot: {
        closureMode: circuitBreakerTripped
          ? "immediate_attention"
          : ownerEval.shouldWake
            ? ownerEval.mode
            : "immediate_attention",
        batchTicketIds: ownerEval.shouldWake ? ownerEval.ticketIds : [row.id],
        ...(circuitBreakerTripped
          ? { circuitBreakerTripped: true, circuitBreaker: circuitBreakerTripped }
          : {}),
      },
    });
  }

  // ==================== Cost Attribution ====================

  getProjectCostSummary(projectId: string, windowDays = 7): OrgProjectCostSummary {
    const t = getOrgScopedTables(projectId);
    const days = Math.min(90, Math.max(1, Math.floor(windowDays)));
    const sinceTs = Date.now() - days * 86_400_000;
    const limits = this.orgGraphService.getEffectiveProjectLimits(projectId);

    const turnRows = this.db
      .prepare(
        `SELECT bt.member_id, bt.trigger_item_id, bt.status, bt.held_reason,
                bt.total_tokens, bt.estimated_cost_usd,
                COALESCE(m.display_name, bt.member_id) AS display_name,
                COALESCE(m.kind, 'bot') AS kind
         FROM ${t.botTurns} bt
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

    const jobRows = t.isGlobal
      ? []
      : (this.db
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
        }>);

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
