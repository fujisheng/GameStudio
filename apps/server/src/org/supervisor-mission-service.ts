import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AutoGroupPolicyModeSchema,
  DEFAULT_RUNTIME_POLICY_MODES,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  DelegationPolicyModeSchema,
  ProjectOrgRuntimeConfigSchema,
  SummaryCadenceModeSchema,
  SupervisorMissionSchema,
  SupervisorMissionScopeKindSchema,
  SupervisorMissionStatusSchema,
  TOKEN_ECONOMY_PRESETS,
  TokenEconomyModeSchema,
  WorkspacePolicyConfigSchema,
  normalizeWorkspacePolicyConfig,
  projectMissionOperationalStatus,
  resolveMemberRuntimePolicy,
  type AutoGroupPolicyMode,
  type DelegationPolicyMode,
  type MemberRuntimeTokenPolicy,
  type ProjectOrgRuntimeConfig,
  type RuntimeModelTier,
  type SummaryCadenceMode,
  type SupervisorMission,
  type SupervisorMissionScopeKind,
  type SupervisorMissionStatus,
  type TokenEconomyMode,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import { ServiceError, parseJson } from "../services/json-helpers.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function clampSummaryChars(raw: string, maxChars: number): string {
  const limit = Math.max(16, Math.floor(maxChars));
  const compact = raw.replace(/\s+/g, " ").trim();
  if (compact.length <= limit) return compact;
  return `${compact.slice(0, Math.max(1, limit - 1))}…`;
}

function formatBoundedBullet(prefix: string, detail: string, maxChars: number): string {
  const limit = Math.max(16, Math.floor(maxChars));
  const cleanDetail = detail.replace(/\s+/g, " ").trim();
  const full = cleanDetail ? `${prefix}${cleanDetail}` : prefix.trimEnd();
  if (full.length <= limit) return full;
  const available = limit - prefix.length;
  if (available <= 4) {
    return clampSummaryChars(full, limit);
  }
  return `${prefix}${clampSummaryChars(cleanDetail, available)}`;
}

function readNonNegInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function readNonNegNum(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

const ATTENTION_TICKET_STATUSES = new Set([
  "failed",
  "blocked",
  "merge_blocked",
  "waiting_human",
]);
const NORMAL_SETTLED_TICKET_STATUSES = new Set(["merged", "stopped"]);
const TERMINAL_MISSION_TICKET_STATUSES = new Set([
  "merged",
  "stopped",
  "failed",
  "blocked",
]);
const TERMINAL_MISSION_WORK_ITEM_STATUSES = new Set([
  "done",
  "canceled",
  "blocked",
]);

interface MissionRow {
  id: string;
  project_id: string | null;
  scope_kind: string;
  origin_thread_id: string | null;
  origin_message_id: string | null;
  owner_member_id: string;
  requested_by_user_id: string | null;
  title: string;
  original_request_text: string;
  status: string;
  delegation_mode: string;
  summary_cadence: string;
  token_economy_mode: string;
  summary_emitted_at: number | null;
  summary_message_id: string | null;
  total_coord_tokens: number;
  total_worker_tokens: number;
  total_cached_tokens: number;
  total_cost_usd: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

interface ProjectOrgConfigRow {
  project_id: string;
  token_economy_mode: string | null;
  delegation_mode: string | null;
  auto_group_mode: string | null;
  summary_cadence: string | null;
  workspace_policy_json?: string | null;
  updated_at: number;
}

interface TicketClosureRow {
  id: string;
  project_id: string;
  title: string;
  status: string;
  owner_member_id: string | null;
  initiator_member_id?: string | null;
  session_purpose?: string | null;
  item_id: string | null;
  mission_id: string | null;
  batch_id: string | null;
  latest_report_json: string | null;
  retained_reason: string | null;
  human_action: string | null;
  created_at: number;
  updated_at: number;
}

interface WorkItemClosureRow {
  id: string;
  number: number;
  title: string;
  status: string;
  owner_member_id: string | null;
  assignee_member_id: string | null;
  updated_at: number;
}

function mapMissionRow(row: MissionRow): SupervisorMission {
  return SupervisorMissionSchema.parse({
    id: row.id,
    projectId: row.project_id ?? null,
    scopeKind: SupervisorMissionScopeKindSchema.catch("project").parse(row.scope_kind),
    originThreadId: row.origin_thread_id ?? null,
    originMessageId: row.origin_message_id ?? null,
    ownerMemberId: row.owner_member_id,
    requestedByUserId: row.requested_by_user_id ?? null,
    title: row.title,
    originalRequestText: row.original_request_text ?? "",
    status: SupervisorMissionStatusSchema.catch("open").parse(row.status),
    delegationMode: DelegationPolicyModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.delegationMode,
    ).parse(row.delegation_mode),
    summaryCadence: SummaryCadenceModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.summaryCadence,
    ).parse(row.summary_cadence),
    tokenEconomyMode: TokenEconomyModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode,
    ).parse(row.token_economy_mode),
    summaryEmittedAt:
      row.summary_emitted_at !== null && row.summary_emitted_at !== undefined
        ? Math.max(0, Math.floor(row.summary_emitted_at))
        : null,
    summaryMessageId: row.summary_message_id ?? null,
    totalCoordTokens: readNonNegInt(row.total_coord_tokens),
    totalWorkerTokens: readNonNegInt(row.total_worker_tokens),
    totalCachedTokens: readNonNegInt(row.total_cached_tokens),
    totalCostUsd: Number(readNonNegNum(row.total_cost_usd).toFixed(6)),
    createdAt: Math.max(0, Math.floor(row.created_at)),
    updatedAt: Math.max(0, Math.floor(row.updated_at)),
    completedAt:
      row.completed_at !== null && row.completed_at !== undefined
        ? Math.max(0, Math.floor(row.completed_at))
        : null,
  });
}

function extractTicketShortSummary(
  row: Pick<
    TicketClosureRow,
    "title" | "latest_report_json" | "retained_reason" | "human_action"
  >,
  maxChars: number,
): string {
  const report = parseJson<Record<string, unknown>>(row.latest_report_json ?? "{}", {});
  const candidate =
    (typeof report.summary === "string" && report.summary.trim()) ||
    (typeof report.executiveSummary === "string" && report.executiveSummary.trim()) ||
    (typeof row.retained_reason === "string" && row.retained_reason.trim()) ||
    (typeof row.human_action === "string" && row.human_action.trim()) ||
    (typeof report.reason === "string" && report.reason.trim()) ||
    row.title ||
    "";
  return clampSummaryChars(candidate, maxChars);
}

function extractReportFallbackUsage(latestReportJson: string | null): {
  tokens: number;
  cachedTokens: number;
  costUsd: number;
} {
  if (!latestReportJson) return { tokens: 0, cachedTokens: 0, costUsd: 0 };
  const parsed = parseJson<Record<string, unknown>>(latestReportJson, {});
  const usageObj =
    parsed.usage && typeof parsed.usage === "object"
      ? (parsed.usage as Record<string, unknown>)
      : parsed;

  const inputTok = readNonNegInt(usageObj.inputTokens ?? usageObj.input_tokens);
  const cachedTok = readNonNegInt(
    usageObj.cachedInputTokens ??
      usageObj.cached_input_tokens ??
      usageObj.cachedTokens ??
      usageObj.cached_tokens,
  );
  const outputTok = readNonNegInt(usageObj.outputTokens ?? usageObj.output_tokens);
  const explicitTotal = readNonNegInt(usageObj.totalTokens ?? usageObj.total_tokens);
  const tokens = explicitTotal > 0 ? explicitTotal : inputTok + cachedTok + outputTok;
  const costUsd = readNonNegNum(
    usageObj.costUsd ??
      usageObj.cost_usd ??
      usageObj.estimatedCostUsd ??
      usageObj.estimated_cost_usd,
  );
  return { tokens, cachedTokens: cachedTok, costUsd };
}

export interface ResolvedProjectRuntimeConfig {
  projectId: string;
  tokenEconomyMode: TokenEconomyMode;
  delegationMode: DelegationPolicyMode;
  autoGroupMode: AutoGroupPolicyMode;
  summaryCadence: SummaryCadenceMode;
  workspacePolicy: WorkspacePolicyConfig;
  overrides: ProjectOrgRuntimeConfig;
  policy: MemberRuntimeTokenPolicy;
  updatedAt: number;
}

export interface CreateSupervisorMissionInput {
  id?: string;
  projectId?: string | null;
  scopeKind?: SupervisorMissionScopeKind;
  originThreadId?: string | null;
  originMessageId?: string | null;
  ownerMemberId: string;
  requestedByUserId?: string | null;
  title: string;
  originalRequestText?: string;
  status?: SupervisorMissionStatus;
  delegationMode?: DelegationPolicyMode;
  summaryCadence?: SummaryCadenceMode;
  tokenEconomyMode?: TokenEconomyMode;
  now?: number;
}

export interface MissionDetailResponse {
  mission: SupervisorMission;
  tickets: Array<{
    id: string;
    title: string;
    status: string;
    ownerMemberId: string | null;
    itemId: string | null;
    batchId: string | null;
    summary: string;
    updatedAt: number;
  }>;
  workItems: Array<{
    id: string;
    number: number;
    title: string;
    status: string;
    ownerMemberId: string | null;
    assigneeMemberId: string | null;
    updatedAt: number;
  }>;
  dynamicGroups: Array<{
    id: string;
    title: string;
    groupStatus: string;
    concludedAt: number | null;
    updatedAt: number;
  }>;
}

export type TicketSettledEvaluation =
  | {
      shouldWake: false;
      reason:
        | "ticket_or_owner_missing"
        | "ticket_not_settled"
        | "cadence_on_demand"
        | "awaiting_batch_quorum"
        | "human_ad_hoc_session"
        | "owner_is_human";
      projectId?: string;
      ownerMemberId?: string | null;
      pendingCount?: number;
      totalCount?: number;
    }
  | {
      shouldWake: true;
      mode: "immediate_attention" | "per_ticket" | "batch_settled";
      projectId: string;
      ownerMemberId: string;
      missionId: string | null;
      batchId: string | null;
      ticketIds: string[];
      summaryMd: string;
      idempotencyKey: string;
    };

export type MissionClosureEvaluation =
  | {
      ready: false;
      reason:
        | "mission_not_found"
        | "already_emitted"
        | "already_awaiting_summary"
        | "mission_terminal"
        | "no_children"
        | "active_tickets_remaining"
        | "active_work_items_remaining"
        | "already_claimed_or_emitted";
      alreadyEmitted: boolean;
      activeTicketIds?: string[];
      activeWorkItemIds?: string[];
    }
  | {
      ready: true;
      missionId: string;
      projectId: string | null;
      ownerMemberId: string;
      originThreadId: string | null;
      needsLlmSummary: boolean;
      skippedLlm: boolean;
      desiredTier: RuntimeModelTier | null;
      hasAnomalies: boolean;
      digestMd: string;
      summaryMd: string | null;
      mission: SupervisorMission;
    };

/**
 * Manages root supervisor missions, per-project runtime policy overrides (`project_org_configs`),
 * real mission cost/token aggregation, Level-1 batch/attention owner wake evaluation,
 * and atomic idempotent Level-2 mission closure with token-economy tiered summarization.
 *
 * All timestamps are INTEGER Unix epoch ms (`Date.now()`).
 */
export class SupervisorMissionService {
  constructor(private readonly db: Database.Database) {}

  private assertProjectExists(projectId: string): void {
    const row = this.db
      .prepare("SELECT id FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { id: string } | undefined;
    if (!row) {
      throw new ServiceError(`Project '${projectId}' not found`, 404, "PROJECT_NOT_FOUND");
    }
  }

  private getConfigRow(projectId: string): ProjectOrgConfigRow | undefined {
    return this.db
      .prepare(
        `SELECT project_id, token_economy_mode, delegation_mode, auto_group_mode,
                summary_cadence, workspace_policy_json, updated_at
         FROM project_org_configs
         WHERE project_id = ?
         LIMIT 1`,
      )
      .get(projectId) as ProjectOrgConfigRow | undefined;
  }

  getProjectRuntimeConfig(projectId: string): ResolvedProjectRuntimeConfig {
    const row = this.getConfigRow(projectId);
    const rawTokenMode = row?.token_economy_mode ?? null;
    const rawDelegationMode = row?.delegation_mode ?? null;
    const rawAutoGroupMode = row?.auto_group_mode ?? null;
    const rawCadenceMode = row?.summary_cadence ?? null;
    const rawWorkspacePolicyJson = row?.workspace_policy_json ?? null;
    const parsedWorkspacePolicyOverride = rawWorkspacePolicyJson
      ? normalizeWorkspacePolicyConfig(parseJson<unknown>(rawWorkspacePolicyJson, null))
      : null;

    const overrides = ProjectOrgRuntimeConfigSchema.parse({
      projectId,
      tokenEconomyMode: rawTokenMode ? TokenEconomyModeSchema.catch("balanced").parse(rawTokenMode) : null,
      delegationMode: rawDelegationMode ? DelegationPolicyModeSchema.catch("smart").parse(rawDelegationMode) : null,
      autoGroupMode: rawAutoGroupMode ? AutoGroupPolicyModeSchema.catch("allow_project_auto").parse(rawAutoGroupMode) : null,
      summaryCadence: rawCadenceMode ? SummaryCadenceModeSchema.catch("batch_closure").parse(rawCadenceMode) : null,
      workspacePolicy: parsedWorkspacePolicyOverride,
      updatedAt: row?.updated_at !== undefined ? Math.max(0, Math.floor(row.updated_at)) : 0,
    });

    const tokenEconomyMode =
      overrides.tokenEconomyMode ?? DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode;
    const delegationMode =
      overrides.delegationMode ?? DEFAULT_RUNTIME_POLICY_MODES.delegationMode;
    const autoGroupMode =
      overrides.autoGroupMode ?? DEFAULT_RUNTIME_POLICY_MODES.autoGroupMode;
    const summaryCadence =
      overrides.summaryCadence ?? DEFAULT_RUNTIME_POLICY_MODES.summaryCadence;
    const workspacePolicy =
      parsedWorkspacePolicyOverride ??
      WorkspacePolicyConfigSchema.parse(DEFAULT_WORKSPACE_POLICY_CONFIG);

    return {
      projectId,
      tokenEconomyMode,
      delegationMode,
      autoGroupMode,
      summaryCadence,
      workspacePolicy,
      overrides,
      policy: resolveMemberRuntimePolicy(tokenEconomyMode),
      updatedAt: overrides.updatedAt,
    };
  }

  upsertProjectRuntimeConfig(
    projectId: string,
    patch: {
      tokenEconomyMode?: TokenEconomyMode | null;
      delegationMode?: DelegationPolicyMode | null;
      autoGroupMode?: AutoGroupPolicyMode | null;
      summaryCadence?: SummaryCadenceMode | null;
      workspacePolicy?: WorkspacePolicyConfig | null;
    },
  ): ResolvedProjectRuntimeConfig {
    this.assertProjectExists(projectId);
    const existing = this.getConfigRow(projectId);
    const now = Date.now();

    const nextTokenMode =
      patch.tokenEconomyMode !== undefined
        ? patch.tokenEconomyMode === null
          ? null
          : TokenEconomyModeSchema.parse(patch.tokenEconomyMode)
        : (existing?.token_economy_mode ?? null);
    const nextDelegationMode =
      patch.delegationMode !== undefined
        ? patch.delegationMode === null
          ? null
          : DelegationPolicyModeSchema.parse(patch.delegationMode)
        : (existing?.delegation_mode ?? null);
    const nextAutoGroupMode =
      patch.autoGroupMode !== undefined
        ? patch.autoGroupMode === null
          ? null
          : AutoGroupPolicyModeSchema.parse(patch.autoGroupMode)
        : (existing?.auto_group_mode ?? null);
    const nextSummaryCadence =
      patch.summaryCadence !== undefined
        ? patch.summaryCadence === null
          ? null
          : SummaryCadenceModeSchema.parse(patch.summaryCadence)
        : (existing?.summary_cadence ?? null);
    const nextWorkspacePolicyJson =
      patch.workspacePolicy !== undefined
        ? patch.workspacePolicy === null
          ? null
          : JSON.stringify(WorkspacePolicyConfigSchema.parse(patch.workspacePolicy))
        : (existing?.workspace_policy_json ?? null);

    this.db
      .prepare(
        `INSERT INTO project_org_configs (
           project_id, token_economy_mode, delegation_mode, auto_group_mode,
           summary_cadence, workspace_policy_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           token_economy_mode = excluded.token_economy_mode,
           delegation_mode = excluded.delegation_mode,
           auto_group_mode = excluded.auto_group_mode,
           summary_cadence = excluded.summary_cadence,
           workspace_policy_json = excluded.workspace_policy_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        projectId,
        nextTokenMode,
        nextDelegationMode,
        nextAutoGroupMode,
        nextSummaryCadence,
        nextWorkspacePolicyJson,
        now,
      );

    return this.getProjectRuntimeConfig(projectId);
  }

  // ==================== Mission CRUD ====================

  createMission(input: CreateSupervisorMissionInput): SupervisorMission {
    const title = input.title.trim();
    if (!title) {
      throw new ServiceError("Mission title is required", 400, "INVALID_MISSION_INPUT");
    }
    const ownerMemberId = input.ownerMemberId.trim();
    if (!ownerMemberId) {
      throw new ServiceError("Mission ownerMemberId is required", 400, "INVALID_MISSION_INPUT");
    }

    const projectId = input.projectId ?? null;
    if (projectId) {
      this.assertProjectExists(projectId);
    }
    const projCfg = projectId ? this.getProjectRuntimeConfig(projectId) : null;
    const now = input.now !== undefined ? Math.max(0, Math.floor(input.now)) : Date.now();
    const id = input.id?.trim() || newId("mis");
    const scopeKind = SupervisorMissionScopeKindSchema.parse(
      input.scopeKind ?? (projectId ? "project" : "global"),
    );
    const status = SupervisorMissionStatusSchema.parse(input.status ?? "open");
    const delegationMode = DelegationPolicyModeSchema.parse(
      input.delegationMode ??
        projCfg?.delegationMode ??
        DEFAULT_RUNTIME_POLICY_MODES.delegationMode,
    );
    const summaryCadence = SummaryCadenceModeSchema.parse(
      input.summaryCadence ??
        projCfg?.summaryCadence ??
        DEFAULT_RUNTIME_POLICY_MODES.summaryCadence,
    );
    const tokenEconomyMode = TokenEconomyModeSchema.parse(
      input.tokenEconomyMode ??
        projCfg?.tokenEconomyMode ??
        DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode,
    );

    this.db
      .prepare(
        `INSERT INTO supervisor_missions (
           id, project_id, scope_kind, origin_thread_id, origin_message_id,
           owner_member_id, requested_by_user_id, title, original_request_text,
           status, delegation_mode, summary_cadence, token_economy_mode,
           created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        scopeKind,
        input.originThreadId ?? null,
        input.originMessageId ?? null,
        ownerMemberId,
        input.requestedByUserId ?? null,
        title,
        input.originalRequestText ?? "",
        status,
        delegationMode,
        summaryCadence,
        tokenEconomyMode,
        now,
        now,
        status === "completed" ? now : null,
      );

    return this.getMissionById(id)!;
  }

  getMissionById(missionId: string): SupervisorMission | null {
    const row = this.db
      .prepare("SELECT * FROM supervisor_missions WHERE id = ? LIMIT 1")
      .get(missionId) as MissionRow | undefined;
    return row ? mapMissionRow(row) : null;
  }

  getMission(projectId: string | null, missionId: string): SupervisorMission | null {
    const row =
      projectId !== null
        ? (this.db
            .prepare(
              "SELECT * FROM supervisor_missions WHERE id = ? AND project_id = ? LIMIT 1",
            )
            .get(missionId, projectId) as MissionRow | undefined)
        : (this.db
            .prepare("SELECT * FROM supervisor_missions WHERE id = ? LIMIT 1")
            .get(missionId) as MissionRow | undefined);
    return row ? mapMissionRow(row) : null;
  }

  listMissions(
    projectId: string,
    opts?: {
      status?: SupervisorMissionStatus | "all";
      ownerMemberId?: string;
      limit?: number;
    },
  ): SupervisorMission[] {
    const clauses = ["project_id = ?"];
    const params: unknown[] = [projectId];
    if (opts?.status && opts.status !== "all") {
      clauses.push("status = ?");
      params.push(SupervisorMissionStatusSchema.parse(opts.status));
    }
    if (opts?.ownerMemberId?.trim()) {
      clauses.push("owner_member_id = ?");
      params.push(opts.ownerMemberId.trim());
    }
    const limit = Math.min(200, Math.max(1, Math.floor(opts?.limit ?? 50)));
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM supervisor_missions
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC, created_at DESC
         LIMIT ?`,
      )
      .all(...params) as MissionRow[];
    return rows.map(mapMissionRow);
  }

  updateMissionStatus(
    projectId: string | null,
    missionId: string,
    status: SupervisorMissionStatus,
    opts?: { completedAt?: number | null; now?: number },
  ): SupervisorMission {
    const parsedStatus = SupervisorMissionStatusSchema.parse(status);
    const existing = this.getMission(projectId, missionId);
    if (!existing) {
      throw new ServiceError(`Mission '${missionId}' not found`, 404, "MISSION_NOT_FOUND");
    }
    const now = opts?.now !== undefined ? Math.max(0, Math.floor(opts.now)) : Date.now();
    const completedAt =
      opts?.completedAt !== undefined
        ? opts.completedAt
        : parsedStatus === "completed"
          ? (existing.completedAt ?? now)
          : existing.completedAt;
    this.db
      .prepare(
        `UPDATE supervisor_missions
         SET status = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(parsedStatus, completedAt, now, missionId);
    return this.getMissionById(missionId)!;
  }

  markMissionInProgressIfOpen(
    projectId: string | null,
    missionId: string,
    now?: number,
  ): SupervisorMission | null {
    const existing = this.getMission(projectId, missionId);
    if (!existing) return null;
    if (existing.status === "open") {
      return this.updateMissionStatus(projectId, missionId, "in_progress", { now });
    }
    return existing;
  }

  syncMissionOperationalStatus(
    projectId: string | null,
    missionId: string,
    opts?: { hasRunningBotTurn?: boolean; now?: number },
  ): SupervisorMission | null {
    const existing = this.getMission(projectId, missionId);
    if (!existing) return null;
    const tickets = this.db
      .prepare(
        `SELECT status FROM scheduling_tickets
         WHERE mission_id = ? AND archived_at IS NULL`,
      )
      .all(missionId) as Array<{ status: string }>;
    let workItems: Array<{ status: string; lifecycleStage?: string | null }> = [];
    try {
      const wiRows = this.db
        .prepare(
          `SELECT status, lifecycle_stage FROM work_items
           WHERE mission_id = ? AND archived_at IS NULL`,
        )
        .all(missionId) as Array<{ status: string; lifecycle_stage?: string | null }>;
      workItems = wiRows.map((w) => ({
        status: w.status,
        lifecycleStage: w.lifecycle_stage ?? null,
      }));
    } catch {
      workItems = [];
    }
    const nextStatus = projectMissionOperationalStatus({
      currentStatus: existing.status,
      tickets,
      workItems,
      hasRunningBotTurn: opts?.hasRunningBotTurn,
    });
    if (nextStatus !== existing.status) {
      return this.updateMissionStatus(projectId, missionId, nextStatus, {
        now: opts?.now,
      });
    }
    return existing;
  }

  getMissionDetail(projectId: string, missionId: string): MissionDetailResponse {
    const existing = this.getMission(projectId, missionId);
    if (!existing) {
      throw new ServiceError(`Mission '${missionId}' not found`, 404, "MISSION_NOT_FOUND");
    }
    const mission = this.refreshMissionUsageTotals(missionId) ?? existing;
    const maxChars = Math.min(
      300,
      resolveMemberRuntimePolicy(mission.tokenEconomyMode).passByReferenceMaxSummaryChars,
    );
    const ticketRows = this.db
      .prepare(
        `SELECT id, project_id, title, status, owner_member_id, item_id, mission_id, batch_id,
                latest_report_json, retained_reason, human_action, created_at, updated_at
         FROM scheduling_tickets
         WHERE mission_id = ? AND archived_at IS NULL
         ORDER BY created_at ASC, id ASC`,
      )
      .all(missionId) as TicketClosureRow[];

    const workItemRows = this.db
      .prepare(
        `SELECT id, number, title, status, owner_member_id, assignee_member_id, updated_at
         FROM work_items
         WHERE mission_id = ? AND archived_at IS NULL
         ORDER BY number ASC, id ASC`,
      )
      .all(missionId) as WorkItemClosureRow[];

    const groupRows = this.db
      .prepare(
        `SELECT id, title, group_status, concluded_at, updated_at
         FROM org_threads
         WHERE mission_id = ? AND is_dynamic_group = 1
         ORDER BY updated_at DESC, id ASC`,
      )
      .all(missionId) as Array<{
      id: string;
      title: string;
      group_status: string;
      concluded_at: number | null;
      updated_at: number;
    }>;

    return {
      mission,
      tickets: ticketRows.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        ownerMemberId: t.owner_member_id ?? null,
        itemId: t.item_id ?? null,
        batchId: t.batch_id ?? null,
        summary: extractTicketShortSummary(t, maxChars),
        updatedAt: Math.max(0, Math.floor(t.updated_at)),
      })),
      workItems: workItemRows.map((w) => ({
        id: w.id,
        number: w.number,
        title: w.title,
        status: w.status,
        ownerMemberId: w.owner_member_id ?? null,
        assigneeMemberId: w.assignee_member_id ?? null,
        updatedAt: Math.max(0, Math.floor(w.updated_at)),
      })),
      dynamicGroups: groupRows.map((g) => ({
        id: g.id,
        title: g.title,
        groupStatus: g.group_status ?? "active",
        concludedAt:
          g.concluded_at !== null && g.concluded_at !== undefined
            ? Math.max(0, Math.floor(g.concluded_at))
            : null,
        updatedAt: Math.max(0, Math.floor(g.updated_at)),
      })),
    };
  }

  // ==================== Root Cost / Usage Aggregation ====================

  refreshMissionUsageTotals(missionId: string): SupervisorMission | null {
    const exists = this.db
      .prepare("SELECT id FROM supervisor_missions WHERE id = ? LIMIT 1")
      .get(missionId) as { id: string } | undefined;
    if (!exists) return null;

    const coordRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN total_tokens > 0 THEN total_tokens ELSE input_tokens + output_tokens END), 0) AS coord_tokens,
           COALESCE(SUM(cached_input_tokens), 0) AS coord_cached_tokens,
           COALESCE(SUM(estimated_cost_usd), 0) AS coord_cost_usd
         FROM bot_turns
         WHERE mission_id = ?
           AND status NOT IN ('held', 'canceled')`,
      )
      .get(missionId) as {
      coord_tokens: number;
      coord_cached_tokens: number;
      coord_cost_usd: number;
    };

    const ticketUsageRows = this.db
      .prepare(
        `SELECT st.id,
                st.latest_report_json,
                owj.input_tokens AS job_input_tokens,
                owj.cached_tokens AS job_cached_tokens,
                owj.output_tokens AS job_output_tokens,
                owj.cost_usd AS job_cost_usd
         FROM scheduling_tickets st
         LEFT JOIN orca_worker_jobs owj ON owj.id = st.id
         WHERE st.mission_id = ?`,
      )
      .all(missionId) as Array<{
      id: string;
      latest_report_json: string | null;
      job_input_tokens: number | null;
      job_cached_tokens: number | null;
      job_output_tokens: number | null;
      job_cost_usd: number | null;
    }>;

    let workerTokens = 0;
    let workerCachedTokens = 0;
    let workerCostUsd = 0;
    for (const row of ticketUsageRows) {
      const jobTok =
        readNonNegInt(row.job_input_tokens) +
        readNonNegInt(row.job_cached_tokens) +
        readNonNegInt(row.job_output_tokens);
      const jobCached = readNonNegInt(row.job_cached_tokens);
      const jobUsd = readNonNegNum(row.job_cost_usd);
      if (jobTok > 0 || jobUsd > 0) {
        workerTokens += jobTok;
        workerCachedTokens += jobCached;
        workerCostUsd += jobUsd;
      } else {
        const rep = extractReportFallbackUsage(row.latest_report_json);
        workerTokens += rep.tokens;
        workerCachedTokens += rep.cachedTokens;
        workerCostUsd += rep.costUsd;
      }
    }

    const totalCoordTokens = readNonNegInt(coordRow.coord_tokens);
    const totalCachedTokens = readNonNegInt(coordRow.coord_cached_tokens) + workerCachedTokens;
    const totalCostUsd = Number(
      (readNonNegNum(coordRow.coord_cost_usd) + workerCostUsd).toFixed(6),
    );
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE supervisor_missions
         SET total_coord_tokens = ?,
             total_worker_tokens = ?,
             total_cached_tokens = ?,
             total_cost_usd = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(totalCoordTokens, workerTokens, totalCachedTokens, totalCostUsd, now, missionId);

    return this.getMissionById(missionId);
  }

  // ==================== Loop A: Level-1 Ticket Closure ====================

  evaluateTicketSettledForOwner(ticketId: string): TicketSettledEvaluation {
    const row = this.db
      .prepare(
        `SELECT id, project_id, title, status, owner_member_id, initiator_member_id, session_purpose,
                item_id, mission_id, batch_id,
                latest_report_json, retained_reason, human_action, created_at, updated_at
         FROM scheduling_tickets
         WHERE id = ?
         LIMIT 1`,
      )
      .get(ticketId) as TicketClosureRow | undefined;
    if (!row) {
      return { shouldWake: false, reason: "ticket_or_owner_missing" };
    }
    if (row.session_purpose === "ad_hoc" && !row.item_id) {
      return {
        shouldWake: false,
        reason: "human_ad_hoc_session",
        projectId: row.project_id,
        ownerMemberId: row.owner_member_id,
      };
    }

    const workItemRow = row.item_id
      ? (this.db
          .prepare(
            `SELECT id, status, owner_member_id, review_policy
             FROM work_items
             WHERE id = ? AND project_id = ?
             LIMIT 1`,
          )
          .get(row.item_id, row.project_id) as
          | { id: string; status: string; owner_member_id: string; review_policy?: string | null }
          | undefined)
      : undefined;
    let wakeOwnerMemberId = workItemRow?.owner_member_id ?? row.owner_member_id;
    if (!wakeOwnerMemberId) {
      return { shouldWake: false, reason: "ticket_or_owner_missing" };
    }

    let ownerMember = this.db
      .prepare("SELECT kind FROM members WHERE id = ? LIMIT 1")
      .get(wakeOwnerMemberId) as { kind?: string } | undefined;
    let ownerKind = ownerMember?.kind ?? "bot";
    if (
      ownerKind === "human" &&
      workItemRow?.owner_member_id &&
      row.owner_member_id &&
      row.owner_member_id !== workItemRow.owner_member_id
    ) {
      const ticketOwnerMember = this.db
        .prepare("SELECT kind FROM members WHERE id = ? LIMIT 1")
        .get(row.owner_member_id) as { kind?: string } | undefined;
      if (ticketOwnerMember?.kind === "bot" || ticketOwnerMember?.kind === "agent") {
        wakeOwnerMemberId = row.owner_member_id;
        ownerMember = ticketOwnerMember;
        ownerKind = ticketOwnerMember.kind;
      }
    }
    if (ownerKind === "human") {
      return {
        shouldWake: false,
        reason: "owner_is_human",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
      };
    }
    const hasActiveBoundBotWorkItem = Boolean(
      workItemRow &&
        workItemRow.status !== "done" &&
        workItemRow.status !== "canceled" &&
        (ownerKind === "bot" || ownerKind === "agent"),
    );

    const isAttention = ATTENTION_TICKET_STATUSES.has(row.status);
    const isNormalSettled = NORMAL_SETTLED_TICKET_STATUSES.has(row.status);
    if (!isAttention && !isNormalSettled) {
      return {
        shouldWake: false,
        reason: "ticket_not_settled",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
      };
    }

    const projCfg = this.getProjectRuntimeConfig(row.project_id);
    const mission = row.mission_id ? this.getMissionById(row.mission_id) : null;
    const effectiveCadence: SummaryCadenceMode =
      mission && mission.summaryCadence !== DEFAULT_RUNTIME_POLICY_MODES.summaryCadence
        ? mission.summaryCadence
        : projCfg.summaryCadence;
    const effectiveMode: TokenEconomyMode =
      mission && mission.tokenEconomyMode !== DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode
        ? mission.tokenEconomyMode
        : projCfg.tokenEconomyMode;
    const maxChars = Math.min(
      300,
      resolveMemberRuntimePolicy(effectiveMode).passByReferenceMaxSummaryChars,
    );

    if (isAttention) {
      const detail = extractTicketShortSummary(row, maxChars);
      const summaryMd = formatBoundedBullet(
        `工单需介入 [${row.status}] ${row.id}：`,
        detail,
        maxChars,
      );
      return {
        shouldWake: true,
        mode: "immediate_attention",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
        missionId: row.mission_id ?? null,
        batchId: row.batch_id ?? null,
        ticketIds: [row.id],
        summaryMd,
        idempotencyKey: `ticket-result:${row.id}:${row.status}:${row.updated_at}`,
      };
    }

    // Separation-of-duties guard: active bot-owned WorkItems MUST wake owner bot even under on_demand
    if (effectiveCadence === "on_demand" && !hasActiveBoundBotWorkItem) {
      return {
        shouldWake: false,
        reason: "cadence_on_demand",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
      };
    }

    if (effectiveCadence === "per_ticket" || !row.batch_id) {
      const detail = extractTicketShortSummary(row, maxChars);
      const summaryMd = formatBoundedBullet(
        `工单已收口 [${row.status}] ${row.id}：`,
        detail,
        maxChars,
      );
      return {
        shouldWake: true,
        mode: "per_ticket",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
        missionId: row.mission_id ?? null,
        batchId: row.batch_id ?? null,
        ticketIds: [row.id],
        summaryMd,
        idempotencyKey: `ticket-result:${row.id}:${row.status}:${row.updated_at}`,
      };
    }

    const siblings = this.db
      .prepare(
        `SELECT id, project_id, title, status, owner_member_id, initiator_member_id, session_purpose,
                item_id, mission_id, batch_id,
                latest_report_json, retained_reason, human_action, created_at, updated_at
         FROM scheduling_tickets
         WHERE project_id = ? AND batch_id = ? AND owner_member_id = ? AND archived_at IS NULL
         ORDER BY created_at ASC, id ASC`,
      )
      .all(row.project_id, row.batch_id, row.owner_member_id ?? wakeOwnerMemberId) as TicketClosureRow[];

    const pendingCount = siblings.filter(
      (s) => !TERMINAL_MISSION_TICKET_STATUSES.has(s.status),
    ).length;
    if (pendingCount > 0) {
      return {
        shouldWake: false,
        reason: "awaiting_batch_quorum",
        projectId: row.project_id,
        ownerMemberId: wakeOwnerMemberId,
        pendingCount,
        totalCount: siblings.length,
      };
    }

    const lines = [
      `## 批次工单已全部收口（batch=${row.batch_id}，共 ${siblings.length} 单，按引用摘要）`,
      ...siblings.map((s) => {
        const snippet = extractTicketShortSummary(s, maxChars);
        return formatBoundedBullet(`- ticket=${s.id} [${s.status}] `, snippet, maxChars);
      }),
    ];
    const sig = crypto
      .createHash("sha1")
      .update(siblings.map((s) => `${s.id}:${s.status}:${s.updated_at}`).join("|"))
      .digest("hex")
      .slice(0, 12);

    return {
      shouldWake: true,
      mode: "batch_settled",
      projectId: row.project_id,
      ownerMemberId: wakeOwnerMemberId,
      missionId: row.mission_id ?? null,
      batchId: row.batch_id,
      ticketIds: siblings.map((s) => s.id),
      summaryMd: lines.join("\n"),
      idempotencyKey: `batch-settled:${row.batch_id}:${wakeOwnerMemberId}:${sig}`,
    };
  }

  // ==================== Loop B: Level-2 Mission Closure ====================

  evaluateMissionClosure(missionId: string): MissionClosureEvaluation {
    return this.db.transaction((): MissionClosureEvaluation => {
      const mRow = this.db
        .prepare("SELECT * FROM supervisor_missions WHERE id = ? LIMIT 1")
        .get(missionId) as MissionRow | undefined;
      if (!mRow) {
        return { ready: false, reason: "mission_not_found", alreadyEmitted: false };
      }
      if (mRow.summary_emitted_at !== null && mRow.summary_emitted_at !== undefined) {
        return { ready: false, reason: "already_emitted", alreadyEmitted: true };
      }
      if (mRow.status === "awaiting_summary") {
        return { ready: false, reason: "already_awaiting_summary", alreadyEmitted: false };
      }
      if (mRow.status === "completed" || mRow.status === "canceled") {
        return { ready: false, reason: "mission_terminal", alreadyEmitted: false };
      }

      const tickets = this.db
        .prepare(
          `SELECT id, project_id, title, status, owner_member_id, item_id, mission_id, batch_id,
                  latest_report_json, retained_reason, human_action, created_at, updated_at
           FROM scheduling_tickets
           WHERE mission_id = ? AND archived_at IS NULL
           ORDER BY created_at ASC, id ASC`,
        )
        .all(missionId) as TicketClosureRow[];

      const workItems = this.db
        .prepare(
          `SELECT id, number, title, status, owner_member_id, assignee_member_id, updated_at
           FROM work_items
           WHERE mission_id = ? AND archived_at IS NULL
           ORDER BY number ASC, id ASC`,
        )
        .all(missionId) as WorkItemClosureRow[];

      if (tickets.length === 0 && workItems.length === 0) {
        return { ready: false, reason: "no_children", alreadyEmitted: false };
      }

      const activeTicketIds = tickets
        .filter((t) => !TERMINAL_MISSION_TICKET_STATUSES.has(t.status))
        .map((t) => t.id);
      if (activeTicketIds.length > 0) {
        return {
          ready: false,
          reason: "active_tickets_remaining",
          alreadyEmitted: false,
          activeTicketIds,
        };
      }

      const activeWorkItemIds = workItems
        .filter((w) => !TERMINAL_MISSION_WORK_ITEM_STATUSES.has(w.status))
        .map((w) => w.id);
      if (activeWorkItemIds.length > 0) {
        return {
          ready: false,
          reason: "active_work_items_remaining",
          alreadyEmitted: false,
          activeWorkItemIds,
        };
      }

      const refreshed = this.refreshMissionUsageTotals(missionId) ?? mapMissionRow(mRow);
      const projCfgRow = mRow.project_id ? this.getConfigRow(mRow.project_id) : undefined;
      const effectiveMode: TokenEconomyMode =
        mRow.token_economy_mode !== DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode
          ? TokenEconomyModeSchema.catch("balanced").parse(mRow.token_economy_mode)
          : projCfgRow?.token_economy_mode
            ? TokenEconomyModeSchema.catch("balanced").parse(projCfgRow.token_economy_mode)
            : DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode;
      const policy = TOKEN_ECONOMY_PRESETS[effectiveMode];
      const maxItemChars = Math.min(300, policy.passByReferenceMaxSummaryChars);

      const now = Date.now();
      const claimed = this.db
        .prepare(
          `UPDATE supervisor_missions
           SET status = 'awaiting_summary', updated_at = ?
           WHERE id = ? AND summary_emitted_at IS NULL
             AND status NOT IN ('awaiting_summary', 'completed', 'canceled')`,
        )
        .run(now, missionId);
      if (claimed.changes === 0) {
        return { ready: false, reason: "already_claimed_or_emitted", alreadyEmitted: true };
      }

      const dynamicGroupCount = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM org_threads
             WHERE mission_id = ? AND is_dynamic_group = 1`,
          )
          .get(missionId) as { cnt: number }
      ).cnt;

      const hasFailedOrBlockedTicket = tickets.some(
        (t) => t.status === "failed" || t.status === "blocked" || t.status === "stopped",
      );
      const hasFailedOrBlockedWorkItem = workItems.some(
        (w) => w.status === "blocked" || w.status === "canceled",
      );
      const crossMemberWorkItems = workItems.filter(
        (w) =>
          (w.assignee_member_id && w.assignee_member_id !== mRow.owner_member_id) ||
          (w.owner_member_id && w.owner_member_id !== mRow.owner_member_id),
      );
      const hasAnomalies = hasFailedOrBlockedTicket || hasFailedOrBlockedWorkItem;
      const isSimpleSingleAgent =
        tickets.length === 1 &&
        tickets[0]!.status === "merged" &&
        !hasFailedOrBlockedTicket &&
        !hasFailedOrBlockedWorkItem &&
        crossMemberWorkItems.length === 0 &&
        dynamicGroupCount === 0 &&
        policy.simpleSingleAgentSkipLlmSummary === true;

      const digestLines: string[] = [
        `## 根任务收口档案（mission=${missionId} · ${clampSummaryChars(mRow.title, 120)}）`,
        `总用量：coord=${refreshed.totalCoordTokens} tok / worker=${refreshed.totalWorkerTokens} tok / cached=${refreshed.totalCachedTokens} tok / cost=$${refreshed.totalCostUsd.toFixed(4)}`,
      ];
      for (const t of tickets) {
        const snippet = extractTicketShortSummary(t, maxItemChars);
        digestLines.push(formatBoundedBullet(`- ticket=${t.id} [${t.status}] `, snippet, maxItemChars));
      }
      for (const w of workItems) {
        digestLines.push(
          formatBoundedBullet(`- item:${w.number} (${w.id}) [${w.status}] `, w.title, maxItemChars),
        );
      }
      const digestMd = digestLines.join("\n");

      if (isSimpleSingleAgent) {
        const single = tickets[0]!;
        const singleSnippet = extractTicketShortSummary(single, maxItemChars);
        const summaryMd = [
          `根任务「${clampSummaryChars(mRow.title, 80)}」（${missionId}）已完成单工单交付，按省流策略跳过额外 LLM 汇总。`,
          formatBoundedBullet(`- ticket=${single.id} [${single.status}] `, singleSnippet, maxItemChars),
          `总用量：coord=${refreshed.totalCoordTokens} tok / worker=${refreshed.totalWorkerTokens} tok / cached=${refreshed.totalCachedTokens} tok / cost=$${refreshed.totalCostUsd.toFixed(4)}`,
        ].join("\n");

        this.db
          .prepare(
            `UPDATE supervisor_missions
             SET status = 'completed',
                 summary_emitted_at = ?,
                 completed_at = COALESCE(completed_at, ?),
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(now, now, now, missionId);

        return {
          ready: true,
          missionId,
          projectId: mRow.project_id ?? null,
          ownerMemberId: mRow.owner_member_id,
          originThreadId: mRow.origin_thread_id ?? null,
          needsLlmSummary: false,
          skippedLlm: true,
          desiredTier: null,
          hasAnomalies: false,
          digestMd,
          summaryMd,
          mission: this.getMissionById(missionId)!,
        };
      }

      return {
        ready: true,
        missionId,
        projectId: mRow.project_id ?? null,
        ownerMemberId: mRow.owner_member_id,
        originThreadId: mRow.origin_thread_id ?? null,
        needsLlmSummary: true,
        skippedLlm: false,
        desiredTier: policy.complexDecisionTier,
        hasAnomalies,
        digestMd,
        summaryMd: null,
        mission: this.getMissionById(missionId)!,
      };
    })();
  }

  markMissionSummaryEmitted(
    missionId: string,
    opts?: {
      summaryMessageId?: string | null;
      finalStatus?: "completed" | "blocked";
      now?: number;
    },
  ): SupervisorMission | null {
    const exists = this.db
      .prepare("SELECT id FROM supervisor_missions WHERE id = ? LIMIT 1")
      .get(missionId) as { id: string } | undefined;
    if (!exists) return null;
    const now = opts?.now !== undefined ? Math.max(0, Math.floor(opts.now)) : Date.now();
    const finalStatus = opts?.finalStatus ?? "completed";
    this.db
      .prepare(
        `UPDATE supervisor_missions
         SET status = ?,
             summary_emitted_at = COALESCE(summary_emitted_at, ?),
             summary_message_id = COALESCE(?, summary_message_id),
             completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?) ELSE completed_at END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        finalStatus,
        now,
        opts?.summaryMessageId ?? null,
        finalStatus,
        now,
        now,
        missionId,
      );
    return this.refreshMissionUsageTotals(missionId);
  }

  /**
   * Reconciles stale unbound `open` missions (e.g. legacy v0.9.1 greeting missions
   * left behind before lazy materialization) to `canceled` and detaches thread pointers.
   */
  reconcileStaleUnboundOpenMissions(opts?: {
    graceMs?: number;
    now?: number;
  }): { canceledMissionIds: string[]; clearedThreadCount: number } {
    const now = opts?.now !== undefined ? Math.max(0, Math.floor(opts.now)) : Date.now();
    const graceMs = Math.max(0, Math.floor(opts?.graceMs ?? 60_000));
    const cutoff = now - graceMs;

    return this.db.transaction(() => {
      const staleRows = this.db
        .prepare(
          `SELECT m.id
           FROM supervisor_missions m
           WHERE m.status = 'open'
             AND m.updated_at <= ?
             AND NOT EXISTS (
               SELECT 1 FROM scheduling_tickets st
               WHERE st.mission_id = m.id AND st.archived_at IS NULL
             )
             AND NOT EXISTS (
               SELECT 1 FROM work_items wi
               WHERE wi.mission_id = m.id AND wi.archived_at IS NULL
             )
             AND NOT EXISTS (
               SELECT 1 FROM org_threads ot
               WHERE ot.mission_id = m.id AND ot.is_dynamic_group = 1 AND ot.group_status = 'active'
             )
             AND NOT EXISTS (
               SELECT 1 FROM bot_turns bt
               WHERE bt.status IN ('queued', 'running')
                 AND (bt.mission_id = m.id OR (m.origin_thread_id IS NOT NULL AND bt.thread_id = m.origin_thread_id))
             )`,
        )
        .all(cutoff) as Array<{ id: string }>;

      if (staleRows.length === 0) {
        return { canceledMissionIds: [], clearedThreadCount: 0 };
      }

      const cancelStmt = this.db.prepare(
        `UPDATE supervisor_missions
         SET status = 'canceled', updated_at = ?
         WHERE id = ? AND status = 'open'`,
      );
      const clearThreadsStmt = this.db.prepare(
        `UPDATE org_threads
         SET mission_id = NULL, updated_at = ?
         WHERE mission_id = ?`,
      );

      const canceledMissionIds: string[] = [];
      let clearedThreadCount = 0;
      for (const row of staleRows) {
        const res = cancelStmt.run(now, row.id);
        if (res.changes > 0) {
          canceledMissionIds.push(row.id);
          const cleared = clearThreadsStmt.run(now, row.id);
          clearedThreadCount += cleared.changes;
        }
      }
      return { canceledMissionIds, clearedThreadCount };
    })();
  }
}
