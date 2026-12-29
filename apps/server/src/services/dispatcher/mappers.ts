import {
  DEFAULT_MODEL_POOL_CONFIG,
  SchedulingTaskTypeSchema,
  mapLegacyWorkspaceMode,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOrgSettings,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  redactSensitiveText,
  type DispatchPreset,
  type ExecutionTelemetry,
  type IntentLane,
  type MandateFidelityMetadata,
  type ModelPoolConfig,
  type SchedulingErrorCategory,
  type SprintContract,
  type TicketDependencyBlockedState,
  type TicketDependencySpec,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import { resolveEffectiveDispatchSettings } from "../../scheduling/capability-dispatch.js";
import type { GateReport } from "../durable-execution-service.js";
import { resolveWorkerRuntime } from "../execution-trace-service.js";
import { parseJson, ServiceError } from "../json-helpers.js";
import type { ModelTier } from "../routing-and-skills-service.js";
import type { StarterGameGenre } from "../starter-game-generator.js";
import type {
  DispatcherContext,
  DispatchMessage,
  DispatchMessageRow,
  OrcaWorkerJob,
  ProjectDispatchThread,
  SettingsRow,
  StudioSettings,
  ThreadRow,
  WorkerJobRow,
} from "./types.js";

export function mapSettingsRow(row: SettingsRow): StudioSettings {
  const taskRouting = normalizeTaskTypeRoutingConfig(
    row.task_routing_json
      ? parseJson<Record<string, unknown>>(row.task_routing_json, {})
      : {},
  );
  const modelFallbackPolicy = normalizeModelFallbackPolicy(
    row.model_fallback_policy_json
      ? parseJson<Record<string, unknown>>(row.model_fallback_policy_json, {})
      : {},
  );
  const rawOverrides = row.model_catalog_overrides_json
    ? parseJson<Record<string, unknown>>(row.model_catalog_overrides_json, {})
    : {};
  const rawPools = row.capability_pools_json
    ? parseJson<Record<string, unknown>>(row.capability_pools_json, {})
    : {};
  const rawActivityRouting = row.activity_routing_json
    ? parseJson<Record<string, unknown>>(row.activity_routing_json, {})
    : {};
  const rawPool = row.model_pool_json
    ? parseJson<Record<string, unknown>>(row.model_pool_json, {})
    : {};
  const preset: DispatchPreset =
    row.dispatch_preset === "quality" ||
    row.dispatch_preset === "economy" ||
    row.dispatch_preset === "custom"
      ? row.dispatch_preset
      : "balanced";
  const schemaVersion: 1 | 2 | 3 =
    row.dispatch_schema_version === 3
      ? 3
      : row.dispatch_schema_version === 2
        ? 2
        : 1;
  const effectiveV2 = resolveEffectiveDispatchSettings({
    dispatchSchemaVersion: schemaVersion,
    dispatchPreset: preset,
    modelCatalogOverrides: normalizeModelCatalogOverrides(rawOverrides),
    capabilityPools: normalizeCapabilityPoolsConfig(rawPools),
    activityRouting: normalizeActivityRoutingConfig(rawActivityRouting, preset),
    modelPool: schemaVersion === 3 ? normalizeModelPoolConfig(rawPool) : undefined,
    dispatcherAgent: row.dispatcher_agent,
    dispatcherModel: row.dispatcher_model,
    dispatcherEffort: row.dispatcher_effort ?? "",
    workerAgent: row.worker_agent,
    workerModel: row.worker_model,
    workerEffort: row.worker_effort ?? "",
    tierT1Model: row.tier_t1_model ?? "",
    tierT2Model: row.tier_t2_model ?? "",
    tierT3Model: row.tier_t3_model ?? "",
    taskRouting,
    modelFallbackPolicy,
  });

  return {
    dispatcherAgent: row.dispatcher_agent,
    dispatcherModel: row.dispatcher_model,
    dispatcherEffort: row.dispatcher_effort ?? "",
    workerAgent: row.worker_agent,
    workerModel: row.worker_model,
    workerEffort: row.worker_effort ?? "",
    outputLanguage: normalizeOutputLanguage(row.output_language),
    trustLevel: row.trust_level,
    maxAutoHealRounds: row.max_auto_heal_rounds,
    fastPathEnabled: row.fast_path_enabled !== 0,
    tierT1Model: row.tier_t1_model ?? "",
    tierT2Model: row.tier_t2_model ?? "",
    tierT3Model: row.tier_t3_model ?? "",
    dailyBudgetUsd: Number(row.daily_budget_usd ?? 0),
    workerStallTimeoutSec: row.worker_stall_timeout_sec ?? 900,
    evolutionMode:
      row.evolution_mode === "auto_project"
        ? "auto_project"
        : row.evolution_mode === "off"
          ? "off"
          : "approval_required",
    maxConcurrentWorkers: Math.max(1, Number(row.max_concurrent_workers ?? 3) || 3),
    mergeAutoL0: row.merge_auto_l0 !== 0,
    mergeStrategy: row.merge_strategy === "squash" ? "squash" : "no_ff",
    taskRouting,
    modelFallbackPolicy,
    dispatchSchemaVersion: effectiveV2.dispatchSchemaVersion,
    dispatchPreset: effectiveV2.dispatchPreset,
    modelCatalogOverrides: effectiveV2.modelCatalogOverrides,
    capabilityPools: effectiveV2.capabilityPools,
    activityRouting: effectiveV2.activityRouting,
    modelPool: effectiveV2.modelPool ?? DEFAULT_MODEL_POOL_CONFIG,
    orgSettings: normalizeOrgSettings(
      row.org_settings_json
        ? parseJson<Record<string, unknown>>(row.org_settings_json, {})
        : {},
    ),
    updatedAt: row.updated_at,
  };
}

export function mapThreadRow(row: ThreadRow): ProjectDispatchThread {
  let interruptedTurn: { userInput: string; startedAt: number } | null = null;
  if (row.interrupted_turn_json && row.status !== "planning") {
    const parsed = parseJson<{ userInput?: string; startedAt?: number } | null>(
      row.interrupted_turn_json,
      null,
    );
    if (parsed && typeof parsed.userInput === "string" && parsed.userInput.trim()) {
      interruptedTurn = {
        userInput: parsed.userInput,
        startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : row.updated_at,
      };
    }
  }
  return {
    projectId: row.project_id,
    orcaRepoPath: row.orca_repo_path,
    dispatcherAgent: row.dispatcher_agent,
    dispatcherModel: row.dispatcher_model,
    status: row.status,
    activeGoal: row.active_goal,
    latestDigest: row.latest_digest,
    lastError: row.last_error,
    interruptedTurn,
    compactedUpToAt: row.compacted_up_to_at ?? null,
    compactionCount: row.compaction_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapMessageRow(row: DispatchMessageRow): DispatchMessage {
  return {
    id: row.id,
    projectId: row.project_id,
    role: row.role,
    kind: row.kind,
    contentMd: row.content_md,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    status: row.status,
    decisionChoice: row.decision_choice,
    authorUserId: row.author_user_id ?? null,
    authorMemberId: row.author_member_id ?? null,
    resolvedByUserId: row.resolved_by_user_id ?? null,
    resolvedByMemberId: row.resolved_by_member_id ?? null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export function mapJobRow(row: WorkerJobRow): OrcaWorkerJob {
  const tierRaw = row.model_tier;
  const modelTier: ModelTier =
    tierRaw === "t1" || tierRaw === "t2" || tierRaw === "t3" ? tierRaw : "t2";
  const gateReport = row.gate_report_json
    ? parseJson<GateReport | null>(row.gate_report_json, null)
    : null;
  const runtime = resolveWorkerRuntime({
    agentId: row.agent_id,
    modelId: row.model_id,
    runtimeDetectedModel: row.runtime_detected_model ?? null,
    modelSource: row.model_source ?? null,
  });
  return {
    id: row.id,
    projectId: row.project_id,
    dispatchMessageId: row.dispatch_message_id,
    orcaRunId: row.orca_run_id,
    orcaDispatchId: row.orca_dispatch_id,
    taskTitle: row.task_title,
    roleLabel: row.role_label,
    taskType: (() => {
      const parsed = row.task_type
        ? SchedulingTaskTypeSchema.safeParse(row.task_type)
        : null;
      return parsed?.success ? parsed.data : "coding";
    })(),
    agentId: runtime.agentId,
    modelId: row.model_id,
    effectiveModelLabel: runtime.effectiveModelLabel,
    modelSource: runtime.modelSource,
    runtimeDetectedModel: row.runtime_detected_model ?? null,
    worktreeMode: row.worktree_mode,
    skillIds: parseJson<string[]>(row.skill_ids_json, []),
    specMd: row.spec_md,
    dependsOnJobIds: parseJson<string[]>(row.depends_on_job_ids_json, []),
    ownerMemberId: row.owner_member_id ?? null,
    itemId: row.item_id ?? null,
    attemptNo: row.attempt_no,
    maxAutoHealRounds: row.max_auto_heal_rounds,
    status: row.status,
    lastError: row.last_error,
    resultSummary: row.result_summary,
    previewUrl: row.preview_url,
    blockedReason: row.blocked_reason ?? null,
    baseGitRef: row.base_git_ref ?? null,
    checkpointPath: row.checkpoint_path ?? null,
    lastProgressAt: row.last_progress_at ?? null,
    stallProbedAt: row.stall_probed_at ?? null,
    modelTier,
    gateStatus: row.gate_status ?? null,
    gateReport,
    inputTokens: row.input_tokens ?? 0,
    cachedTokens: row.cached_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    costUsd: Number(row.cost_usd ?? 0),
    resumeMode: row.resume_mode ?? null,
    startedAt: row.started_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    archivedAt: row.archived_at ?? null,
    archivedReason: row.archived_reason ?? null,
  };
}

export function inferStarterGenre(name: string, idea: string): StarterGameGenre {
  const combined = `${name} ${idea}`;
  if (/三消|消除|match-?3|puzzle|连连看/i.test(combined)) return "puzzle";
  if (/塔防|tower/i.test(combined)) return "tower_defense";
  if (/肉鸽|roguelike|割草/i.test(combined)) return "roguelike";
  if (/卡牌|card/i.test(combined)) return "card";
  if (/剧情|冒险|adventure/i.test(combined)) return "adventure";
  return "custom";
}

export function slugifyName(raw: string): string {
  const base = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `game-${Date.now().toString(36)}`;
}

export function formatOutlinePreview(contentMd: string, maxLen = 80): string {
  const collapsed = contentMd.replace(/\s+/g, " ").trim();
  if (!collapsed) return "(空消息)";
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

export function formatDispatchCursor(row: { created_at: number; _rowid: number }): string {
  return `${row.created_at}:${row._rowid}`;
}

export function formatModelNotSelectedError(
  pool: ModelPoolConfig,
  providerId: string,
  modelId?: string | null,
): ServiceError {
  const selectedList = pool.entries.map((e) => `${e.providerId}/${e.modelId}`);
  const listText =
    selectedList.length > 0 ? selectedList.join(", ") : "(空 — 请先在设置中选择模型)";
  const targetLabel = modelId?.trim() ? `${providerId}/${modelId.trim()}` : providerId;
  return new ServiceError(
    `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${listText}`,
    400,
    "MODEL_NOT_SELECTED",
  );
}

export function enrichJobWithTicketFidelity(
  ctx: DispatcherContext,
  job: OrcaWorkerJob,
  preloadedTicket?: {
    status?: string | null;
    modelEffort?: string | null;
    producerVerbatim?: string | null;
    coordinatorSummary?: string | null;
    mandateFidelity?: MandateFidelityMetadata | null;
    intentLane?: IntentLane | null;
    sprintContract?: SprintContract | null;
    dependencySpec?: TicketDependencySpec | null;
    dependencyBlocked?: TicketDependencyBlockedState | null;
    drainDeferCount?: number;
    errorCategory?: SchedulingErrorCategory | null;
    errorSummary?: string | null;
    retainedReason?: string | null;
    requestedWorkspaceMode?: WorkspaceModeV2 | null;
    workspaceMode?: string | null;
    telemetry?: ExecutionTelemetry | null;
  } | null,
): OrcaWorkerJob {
  const ticket =
    preloadedTicket !== undefined
      ? preloadedTicket
      : ctx.schedulingOrchestrator.engine.getTicket(job.id);
  if (!ticket) return job;
  const dependencyProgress =
    ctx.schedulingOrchestrator.engine.getTicketDependencyProgress(job.id);
  const telemetry =
    ctx.schedulingOrchestrator.telemetryTracker.getTelemetry(job.id) ??
    ticket.telemetry ??
    null;
  const recovery = ctx.schedulingOrchestrator.state.recoveryTracker.get(job.id);
  const rawErr = job.lastError ?? ticket.errorSummary ?? ticket.retainedReason ?? null;
  const safeErr = rawErr ? redactSensitiveText(rawErr).slice(0, 500) : null;
  return {
    ...job,
    modelEffort: ticket.modelEffort ?? null,
    ticketStatus: ticket.status ?? null,
    producerVerbatim: ticket.producerVerbatim ?? null,
    coordinatorSummary: ticket.coordinatorSummary ?? null,
    mandateFidelity: ticket.mandateFidelity ?? null,
    intentLane: ticket.intentLane ?? null,
    sprintContract: ticket.sprintContract ?? null,
    dependencySpec: ticket.dependencySpec ?? null,
    dependencyBlocked: ticket.dependencyBlocked ?? null,
    dependencyProgress,
    drainDeferCount: ticket.drainDeferCount ?? 0,
    lastError: safeErr,
    recovery: recovery ?? null,
    telemetry,
    errorCategory: ticket.errorCategory ?? telemetry?.errorCategory ?? null,
    errorSummary: safeErr ?? telemetry?.errorSummary ?? null,
    workspaceMode: mapLegacyWorkspaceMode(
      ticket.requestedWorkspaceMode ?? telemetry?.workspaceMode ?? ticket.workspaceMode ?? job.worktreeMode,
    ),
  };
}
