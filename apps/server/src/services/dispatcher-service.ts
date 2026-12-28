import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DEFAULT_MODEL_POOL_CONFIG,
  MATRIX_CORE_CAPABILITIES,
  STUDIO_GLOBAL_SCOPE_ID,
  SchedulingTaskTypeSchema,
  buildDefaultMatrixEntry,
  buildModelCatalogKey,
  compileReportAnnotationsForCoordinator,
  filterProvidersToSelectedPool,
  hasSendableChatQuoteContent,
  isMergeConflictBrief,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOrgGuardrailConfig,
  normalizeOrgSettings,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  type OrgFeatureFlags,
  type OrgGuardrailConfig,
  type OrgSettings,
  type ActivityRoutingConfig,
  type ApplyProjectStandardizationBody,
  type CapabilityPoolsConfig,
  type ChatInteractionMode,
  type ChatQuote,
  type ConvertReportAnnotationsInput,
  type ConvertReportAnnotationsResponse,
  type CreateReportAnnotationInput,
  type DispatchAttachment,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type ExecutionModelSource,
  type ModelCatalogOverride,
  type ModelCatalogOverrides,
  type ModelPoolConfig,
  type ModelPoolEntry,
  type ModelTier as ProtocolModelTier,
  type TaskDifficulty,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ExplorePlanStatus,
  type ExploreTodoTask,
  type GetTaskReportDiffRawQuery,
  type GetTaskReportFileDiffQuery,
  type IntentLane,
  type ListReportAnnotationsQuery,
  type ListTaskReportsQuery,
  type MandateFidelityMetadata,
  type MergeConflictBrief,
  type ModelFallbackPolicy,
  type OutputLanguage,
  type PendingCoordinatorSwitch,
  type ProjectEngineType,
  type ProjectExecutionTrace,
  type ProjectHookRule,
  type ProjectHooksConfig,
  type ProjectStructureAudit,
  type QuotaPoolCooldown,
  type ReportAnnotation,
  type ReportAnnotationCountsResponse,
  type ReportAnnotationsResponse,
  type ReportReviewConversionPayload,
  type SchedulingTaskType,
  type Skill,
  type SprintContract,
  type StandardizationApplyResult,
  type StandardizationRollbackResult,
  type StudioGlobalBoardQuery,
  type StudioGlobalBoardResponse,
  type StudioGlobalThreadStatus,
  type TaskReportDiffFilesResponse,
  type TaskReportFileDiffResponse,
  type TaskTypeRoutingConfig,
  type TaskTypeRoutingRule,
  type TasteProfile,
  type TasteProfileCategory,
  type TasteProfileScope,
  type TicketDependencyBlockedState,
  type TicketDependencyProgress,
  type TicketDependencySpec,
  type UpdateReportAnnotationInput,
  type UpsertTaskReportInput,
  type WorkerLiveActivityProtocol,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import { formatDispatchAttachmentSummary } from "./dispatch-attachment-service.js";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import type { ServerConfig } from "../config.js";
import type { RuntimeStatus } from "../scheduling/runtime-driver.js";
import {
  computePoolBufferExhaustedKeys,
  resolveEffectiveDispatchSettings,
  type EffectiveModelCatalogResult,
} from "../scheduling/capability-dispatch.js";
import { reconcileStaleDecisionCards } from "../scheduling/decision-card-lifecycle.js";
import {
  ensureGlobalThreadRow,
  reconcileGlobalDecisionCards,
} from "../scheduling/global-dispatch-helpers.js";
import type { SchedulingOrchestrator } from "../scheduling/scheduling-orchestrator.js";
import { GlobalBoardService } from "./global-board-service.js";
import { buildUpdateSet, parseJson, ServiceError } from "./json-helpers.js";
import { scanLocalProject } from "./local-skill-scanner.js";
import {
  buildProjectExecutionTrace,
  resolveCoordinatorRuntime,
  resolveWorkerRuntime,
} from "./execution-trace-service.js";
import type { ProjectService } from "./project-service.js";
import type { OrgDecisionActor, OrgMessageAuthor } from "../org/org-hooks.js";
import type { SkillService } from "./skill-service.js";
import {
  readKnowledgeTextFile,
  resolveKnowledgeRawFile,
  resolveProjectWorkspaceRoot,
  scanProjectKnowledge,
  updateKnowledgeDocAdmission,
  updateKnowledgeDocStatus,
  writeKnowledgeTextFile,
  type KnowledgeCategory,
  type KnowledgeDocStatus,
  type KnowledgeDocType,
  type KnowledgeItemRef,
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
  type ScanKnowledgeOptions,
} from "./project-knowledge-service.js";
import {
  TaskReportService,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "./task-report-service.js";
import { TaskReportDiffService } from "./task-report-diff-service.js";
import { ReportAnnotationService } from "./report-annotation-service.js";
import {
  applyProjectStandardization as applyWorkspaceStandardization,
  auditProjectStructure,
  rollbackProjectStandardization as rollbackWorkspaceStandardization,
} from "./project-standardization-service.js";
import {
  compactDispatchHistory,
  ensureProjectLedgers,
  getLatestCompaction,
  getProjectLedgersPayload,
  listCompactions,
  refreshProjectRepoMap,
  refreshProjectStateDigest,
  type DispatchCompactionRecord,
  type ProjectLedgersPayload,
} from "./project-ledger-service.js";
import type { GateReport } from "./durable-execution-service.js";
import {
  getProjectMetrics,
  getTodayStudioCostUsd,
  type ModelTier,
  type ProjectMetricsPayload,
} from "./routing-and-skills-service.js";
import { EvolutionService } from "./evolution-service.js";
import { WorkflowService } from "./workflow-service.js";
import {
  scaffoldStarterWebGame,
  type StarterGameGenre,
} from "./starter-game-generator.js";
import { resolveValidatedParentDir } from "./workspace-browser-service.js";

export type TrustLevel = "confirm_every_step" | "key_decisions" | "full_auto";
export type DispatchThreadStatus =
  | "idle"
  | "planning"
  | "working"
  | "needs_you"
  | "new_outcome"
  | "error"
  | "paused";
export type DispatchMessageRole = "user" | "dispatcher" | "system";
export type DispatchMessageKind =
  | "text"
  | "progress_capsule"
  | "decision_card"
  | "outcome_card"
  | "error";
export type DispatchMessageStatus =
  | "sent"
  | "pending_decision"
  | "resolved"
  | "superseded";
export type OrcaWorkerJobStatus =
  | "queued"
  | "starting"
  | "running"
  | "needs_input"
  | "done"
  | "failed"
  | "stopped";

export interface StudioSettings {
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort: string;
  workerAgent: string;
  workerModel: string;
  workerEffort: string;
  outputLanguage: OutputLanguage;
  trustLevel: TrustLevel;
  maxAutoHealRounds: number;
  fastPathEnabled: boolean;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  dailyBudgetUsd: number;
  workerStallTimeoutSec: number;
  evolutionMode: "off" | "approval_required" | "auto_project";
  maxConcurrentWorkers: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
  taskRouting: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy: ModelFallbackPolicy;
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  modelCatalogOverrides: ModelCatalogOverrides;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelPool: ModelPoolConfig;
  orgSettings: OrgSettings;
  updatedAt: number;
}

export interface ProjectDispatchThread {
  projectId: string;
  orcaRepoPath: string | null;
  dispatcherAgent: string | null;
  dispatcherModel: string | null;
  effectiveDispatcherAgent?: string;
  effectiveDispatcherModel?: string | null;
  effectiveDispatcherModelLabel?: string;
  dispatcherModelSource?: ExecutionModelSource;
  pendingCoordinatorSwitch?: PendingCoordinatorSwitch | null;
  status: DispatchThreadStatus;
  activeGoal: string;
  latestDigest: string;
  lastError: string | null;
  interruptedTurn?: { userInput: string; startedAt: number } | null;
  compactedUpToAt?: number | null;
  compactionCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface DispatchMessage {
  id: string;
  projectId: string;
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  contentMd: string;
  payload: Record<string, unknown>;
  status: DispatchMessageStatus;
  decisionChoice: string | null;
  authorUserId?: string | null;
  authorMemberId?: string | null;
  authorDisplayName?: string | null;
  authorKind?: string | null;
  resolvedByUserId?: string | null;
  resolvedByMemberId?: string | null;
  resolvedByDisplayName?: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface OrcaWorkerJob {
  id: string;
  projectId: string;
  dispatchMessageId: string | null;
  orcaRunId: string | null;
  orcaDispatchId: string | null;
  taskTitle: string;
  roleLabel: string;
  taskType?: SchedulingTaskType;
  agentId: string;
  modelId: string | null;
  modelEffort?: string | null;
  effectiveModelLabel?: string;
  modelSource?: ExecutionModelSource;
  runtimeDetectedModel?: string | null;
  worktreeMode: string;
  skillIds: string[];
  specMd: string;
  producerVerbatim?: string | null;
  coordinatorSummary?: string | null;
  mandateFidelity?: MandateFidelityMetadata | null;
  intentLane?: IntentLane | null;
  sprintContract?: SprintContract | null;
  dependsOnJobIds: string[];
  ownerMemberId?: string | null;
  itemId?: string | null;
  ticketStatus?: string | null;
  dependencySpec?: TicketDependencySpec | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
  dependencyProgress?: TicketDependencyProgress | null;
  drainDeferCount?: number;
  attemptNo: number;
  maxAutoHealRounds: number;
  status: OrcaWorkerJobStatus;
  lastError: string | null;
  resultSummary: string | null;
  previewUrl: string | null;
  blockedReason?: string | null;
  baseGitRef?: string | null;
  checkpointPath?: string | null;
  lastProgressAt?: number | null;
  stallProbedAt?: number | null;
  modelTier?: ModelTier;
  gateStatus?: string | null;
  gateReport?: GateReport | null;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  resumeMode?: string | null;
  startedAt: number | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  archivedAt?: number | null;
  archivedReason?: string | null;
  deliverables?: KnowledgeItemRef[];
  referencedDocs?: KnowledgeItemRef[];
  liveActivity?: WorkerLiveActivityProtocol | null;
  activeWorkersCount?: number;
  workerSessions?: WorkerSessionSummary[];
}

export interface DispatchProjectOverviewItem {
  projectId: string;
  projectName: string;
  slug: string;
  engineType: ProjectEngineType;
  status: DispatchThreadStatus;
  activeWorkersCount: number;
  totalJobsCount: number;
  doneJobsCount: number;
  pendingDecisionCount: number;
  runningCount?: number;
  queuedCount?: number;
  attentionCount?: number;
  doneTodayCount?: number;
  reportCount?: number;
  activeGoal: string;
  latestDigest: string;
  repoPath: string | null;
  dispatcherAgent: string;
  dispatcherModel: string;
  updatedAt: number;
}

export interface PendingDecisionItem {
  messageId: string;
  projectId: string;
  projectName: string;
  scope?: "project" | "global";
  title: string;
  question: string;
  options: Array<{ id: string; label: string; description?: string }>;
  mergeQueueDecision?: boolean;
  conflictingFiles?: string[];
  worktreePath?: string | null;
  mergeConflictBrief?: MergeConflictBrief | null;
  createdAt: number;
}

export interface StudioGlobalThreadOverview {
  status: StudioGlobalThreadStatus;
  activeGoal: string;
  latestDigest: string;
  pendingDecisionCount: number;
  updatedAt: number;
}

export interface DispatchOverview {
  projects: DispatchProjectOverviewItem[];
  pendingDecisions: PendingDecisionItem[];
  pendingEvolutionCount?: number;
  pendingEvolutions?: ReturnType<EvolutionService["listProposals"]>;
  globalThread?: StudioGlobalThreadOverview;
}

export interface StudioGlobalDispatchThread {
  id: "global";
  dispatcherAgent: string | null;
  dispatcherModel: string | null;
  effectiveDispatcherAgent?: string;
  effectiveDispatcherModel?: string | null;
  effectiveDispatcherModelLabel?: string;
  dispatcherModelSource?: ExecutionModelSource;
  pendingCoordinatorSwitch?: PendingCoordinatorSwitch | null;
  status: StudioGlobalThreadStatus;
  activeGoal: string;
  latestDigest: string;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StudioGlobalDispatchMessage {
  id: string;
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  contentMd: string;
  payload: Record<string, unknown>;
  targetProjectIds: string[];
  linkedProjectId: string | null;
  linkedProjectMessageId: string | null;
  status: DispatchMessageStatus;
  decisionChoice: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface StudioGlobalDispatchMessagesPage {
  messages: StudioGlobalDispatchMessage[];
  pagination: DispatchMessagePagination;
  targetFound?: boolean;
}

export interface StudioGlobalDispatchState {
  thread: StudioGlobalDispatchThread;
  messages: StudioGlobalDispatchMessage[];
  messagePagination: DispatchMessagePagination;
  userMessageOutline: DispatchOutlineItem[];
  pendingDecisionIds: string[];
}

export interface DispatchMessagePagination {
  totalCount: number;
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  oldestCursor: string | null;
  newestCursor: string | null;
}

export interface DispatchOutlineItem {
  id: string;
  turnIndex: number;
  preview: string;
  createdAt: number;
}

export interface DispatchMessagesPage {
  messages: DispatchMessage[];
  pagination: DispatchMessagePagination;
  targetFound?: boolean;
}

export interface ProjectDispatchState {
  thread: ProjectDispatchThread;
  messages: DispatchMessage[];
  jobs: OrcaWorkerJob[];
  archivedJobsCount?: number;
  archivedDagTasksCount?: number;
  skills: Skill[];
  screenshots?: Array<{ name: string; url: string }>;
  knowledgeCount?: number;
  compactionsCount?: number;
  latestCompaction?: DispatchCompactionRecord | null;
  pendingEvolutionsCount?: number;
  metrics?: ProjectMetricsPayload;
  messagePagination?: DispatchMessagePagination;
  userMessageOutline?: DispatchOutlineItem[];
  pendingDecisionIds?: string[];
}

export interface WorkerLogMessage {
  role?: string;
  subject?: string;
  body: string;
  createdAt?: string | number | null;
}

interface SettingsRow {
  id: string;
  dispatcher_agent: string;
  dispatcher_model: string;
  dispatcher_effort?: string;
  worker_agent: string;
  worker_model: string;
  worker_effort?: string;
  output_language?: string;
  trust_level: TrustLevel;
  max_auto_heal_rounds: number;
  fast_path_enabled?: number;
  tier_t1_model?: string;
  tier_t2_model?: string;
  tier_t3_model?: string;
  daily_budget_usd?: number;
  worker_stall_timeout_sec?: number;
  evolution_mode?: string;
  max_concurrent_workers?: number;
  merge_auto_l0?: number;
  merge_strategy?: string;
  task_routing_json?: string;
  model_fallback_policy_json?: string;
  dispatch_schema_version?: number;
  model_catalog_overrides_json?: string;
  capability_pools_json?: string;
  activity_routing_json?: string;
  model_pool_json?: string;
  dispatch_preset?: string;
  org_settings_json?: string;
  updated_at: number;
}

interface ThreadRow {
  project_id: string;
  orca_repo_path: string | null;
  dispatcher_agent: string | null;
  dispatcher_model: string | null;
  status: DispatchThreadStatus;
  active_goal: string;
  latest_digest: string;
  last_error: string | null;
  interrupted_turn_json?: string | null;
  compacted_up_to_at?: number | null;
  compaction_count?: number;
  created_at: number;
  updated_at: number;
}

interface DispatchMessageRow {
  id: string;
  project_id: string;
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  content_md: string;
  payload_json: string;
  status: DispatchMessageStatus;
  decision_choice: string | null;
  author_user_id?: string | null;
  author_member_id?: string | null;
  resolved_by_user_id?: string | null;
  resolved_by_member_id?: string | null;
  created_at: number;
  resolved_at: number | null;
}

interface DispatchMessageRowWithRowId extends DispatchMessageRow {
  _rowid: number;
}

interface WorkerJobRow {
  id: string;
  project_id: string;
  dispatch_message_id: string | null;
  orca_run_id: string | null;
  orca_dispatch_id: string | null;
  task_title: string;
  role_label: string;
  task_type?: string | null;
  agent_id: string;
  model_id: string | null;
  worktree_mode: string;
  skill_ids_json: string;
  spec_md: string;
  depends_on_job_ids_json: string;
  attempt_no: number;
  max_auto_heal_rounds: number;
  status: OrcaWorkerJobStatus;
  last_error: string | null;
  result_summary: string | null;
  preview_url: string | null;
  blocked_reason?: string | null;
  base_git_ref?: string | null;
  checkpoint_path?: string | null;
  last_progress_at?: number | null;
  stall_probed_at?: number | null;
  model_tier?: string | null;
  model_source?: string | null;
  runtime_detected_model?: string | null;
  gate_status?: string | null;
  gate_report_json?: string | null;
  input_tokens?: number;
  cached_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
  resume_mode?: string | null;
  started_at: number | null;
  owner_member_id?: string | null;
  item_id?: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
  archived_at?: number | null;
  archived_reason?: string | null;
}

export interface DispatcherServiceDeps {
  config: ServerConfig;
  db: Database.Database;
  projectService: ProjectService;
  skillService: SkillService;
  authService: AuthService;
  schedulingOrchestrator: SchedulingOrchestrator;
  workflowService?: WorkflowService;
  evolutionService?: EvolutionService;
  onBroadcastDispatchUpdated?: (projectId: string) => void;
  onProjectCreated?: (
    projectId: string,
    userId: string,
    orgTemplateSlug?: string | null,
  ) => void;
}

function mapSettingsRow(row: SettingsRow): StudioSettings {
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

function mapThreadRow(row: ThreadRow): ProjectDispatchThread {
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

function mapMessageRow(row: DispatchMessageRow): DispatchMessage {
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

function mapJobRow(row: WorkerJobRow): OrcaWorkerJob {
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

function inferStarterGenre(name: string, idea: string): StarterGameGenre {
  const combined = `${name} ${idea}`;
  if (/三消|消除|match-?3|puzzle|连连看/i.test(combined)) return "puzzle";
  if (/塔防|tower/i.test(combined)) return "tower_defense";
  if (/肉鸽|roguelike|割草/i.test(combined)) return "roguelike";
  if (/卡牌|card/i.test(combined)) return "card";
  if (/剧情|冒险|adventure/i.test(combined)) return "adventure";
  return "custom";
}

function slugifyName(raw: string): string {
  const base = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `game-${Date.now().toString(36)}`;
}

function formatOutlinePreview(contentMd: string, maxLen = 80): string {
  const collapsed = contentMd.replace(/\s+/g, " ").trim();
  if (!collapsed) return "(空消息)";
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

function formatDispatchCursor(row: { created_at: number; _rowid: number }): string {
  return `${row.created_at}:${row._rowid}`;
}

/**
 * Control-plane facade for GameStudio's project-scoped conversations, settings,
 * knowledge base, durable ledgers, execution traces, and self-hosted ACP scheduling.
 */
export class DispatcherService {
  private readonly config: ServerConfig;
  private readonly db: Database.Database;
  private readonly projectService: ProjectService;
  private readonly skillService: SkillService;
  private readonly authService: AuthService;
  private readonly workflowService: WorkflowService;
  private readonly evolutionService: EvolutionService;
  private readonly taskReportService: TaskReportService;
  private readonly taskReportDiffService: TaskReportDiffService;
  private readonly reportAnnotationService: ReportAnnotationService;
  private readonly globalBoardService: GlobalBoardService;
  private readonly schedulingOrchestrator: SchedulingOrchestrator;
  private readonly onBroadcastDispatchUpdated?: (projectId: string) => void;
  private readonly onProjectCreated?: (
    projectId: string,
    userId: string,
    orgTemplateSlug?: string | null,
  ) => void;

  constructor(deps: DispatcherServiceDeps) {
    this.config = deps.config;
    this.db = deps.db;
    this.projectService = deps.projectService;
    this.skillService = deps.skillService;
    this.authService = deps.authService;
    this.schedulingOrchestrator = deps.schedulingOrchestrator;
    this.taskReportService = new TaskReportService(deps.db);
    this.taskReportDiffService = new TaskReportDiffService(deps.db);
    this.reportAnnotationService = new ReportAnnotationService(deps.db);
    this.globalBoardService = new GlobalBoardService(
      this.db,
      this.projectService,
      this.schedulingOrchestrator,
      () => this.getSettings().maxConcurrentWorkers,
    );
    this.workflowService =
      deps.workflowService ??
      new WorkflowService(deps.db, { skillService: deps.skillService });
    this.evolutionService =
      deps.evolutionService ??
      new EvolutionService(deps.db, {
        projectService: deps.projectService,
        skillService: deps.skillService,
        workflowService: this.workflowService,
      });
    this.schedulingOrchestrator.setEvolutionService(this.evolutionService);
    this.onBroadcastDispatchUpdated = deps.onBroadcastDispatchUpdated;
    this.onProjectCreated = deps.onProjectCreated;
  }

  getEvolutionService(): EvolutionService {
    return this.evolutionService;
  }

  async close(): Promise<void> {
    // Lifecycle owned cleanly by SchedulingOrchestrator
  }

  private broadcastUpdate(projectId: string): void {
    this.onBroadcastDispatchUpdated?.(projectId);
  }

  getSettings(): StudioSettings {
    const existing = this.db
      .prepare("SELECT * FROM studio_settings WHERE id = 'default'")
      .get() as SettingsRow | undefined;
    if (existing) {
      return mapSettingsRow(existing);
    }
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO studio_settings (
          id, orca_environment, dispatcher_agent, dispatcher_model,
          worker_agent, worker_model, trust_level, max_auto_heal_rounds, updated_at
        ) VALUES ('default', 'local', 'opencode2', '', 'antigravity', '', 'key_decisions', 2, ?)`,
      )
      .run(now);
    return this.getSettings();
  }

  getPublicSettings(options?: { includeLegacy?: boolean }): StudioSettings {
    const settings = this.getSettings();
    if (settings.dispatchSchemaVersion !== 3 || options?.includeLegacy) {
      return settings;
    }
    const pool = settings.modelPool;
    const redactedTaskRouting = normalizeTaskTypeRoutingConfig({});
    for (const [k, rule] of Object.entries(settings.taskRouting) as Array<
      [SchedulingTaskType, TaskTypeRoutingRule]
    >) {
      const allowed = isTargetAllowedByPool(pool, rule.providerId, rule.modelId);
      const allowedFallbacks = (rule.fallbacks ?? []).filter((fb) =>
        isModelSelectedInPool(pool, fb.providerId, fb.modelId),
      );
      redactedTaskRouting[k] = {
        enabled: rule.enabled,
        providerId: allowed ? rule.providerId : "",
        modelId: allowed ? rule.modelId : "",
        ...(allowed && rule.effort ? { effort: rule.effort } : {}),
        ...(allowedFallbacks.length > 0 ? { fallbacks: allowedFallbacks } : {}),
      };
    }
    const dispatcherAllowed =
      !settings.dispatcherModel.trim() ||
      isModelSelectedInPool(pool, settings.dispatcherAgent, settings.dispatcherModel);
    const workerAllowed =
      !settings.workerModel.trim() ||
      isModelSelectedInPool(pool, settings.workerAgent, settings.workerModel);
    return {
      ...settings,
      dispatcherModel: dispatcherAllowed ? settings.dispatcherModel : "",
      workerModel: workerAllowed ? settings.workerModel : "",
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      capabilityPools: normalizeCapabilityPoolsConfig({}),
      activityRouting: normalizeActivityRoutingConfig({}, settings.dispatchPreset),
      modelCatalogOverrides: {},
      taskRouting: redactedTaskRouting,
    };
  }

  private formatModelNotSelectedError(
    pool: ModelPoolConfig,
    providerId: string,
    modelId?: string | null,
  ): ServiceError {
    const selectedList = pool.entries.map((e) => `${e.providerId}/${e.modelId}`);
    const listText = selectedList.length > 0 ? selectedList.join(", ") : "(空 — 请先在设置中选择模型)";
    const targetLabel = modelId?.trim() ? `${providerId}/${modelId.trim()}` : providerId;
    return new ServiceError(
      `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${listText}`,
      400,
      "MODEL_NOT_SELECTED",
    );
  }

  updateSettings(
    patch: Partial<{
      dispatcherAgent: string;
      dispatcherModel: string;
      dispatcherEffort: string;
      workerAgent: string;
      workerModel: string;
      workerEffort: string;
      outputLanguage: OutputLanguage;
      trustLevel: TrustLevel;
      maxAutoHealRounds: number;
      fastPathEnabled: boolean;
      tierT1Model: string;
      tierT2Model: string;
      tierT3Model: string;
      dailyBudgetUsd: number;
      workerStallTimeoutSec: number;
      evolutionMode: "off" | "approval_required" | "auto_project";
      maxConcurrentWorkers: number;
      mergeAutoL0: boolean;
      mergeStrategy: "no_ff" | "squash";
      taskRouting: TaskTypeRoutingConfig;
      modelFallbackPolicy: Partial<ModelFallbackPolicy>;
      dispatchSchemaVersion: 1 | 2 | 3;
      dispatchPreset: DispatchPreset;
      modelCatalogOverrides: ModelCatalogOverrides;
      capabilityPools: CapabilityPoolsConfig;
      activityRouting: ActivityRoutingConfig;
      modelPool: ModelPoolConfig;
      orgSettings: Partial<{
        featureFlags: Partial<OrgFeatureFlags>;
        defaultNewProjectOrgTemplateSlug: string;
        autoCreateItemForL1Tickets: boolean;
        maxOrgDepth: number;
        maxBots: number;
        directorDailyDigestEnabled: boolean;
        directorDailyDigestHour: number;
        memorySweepIntervalHours: number;
        memoryCompactionIntervalDays: number;
        exportMemoryMirrorToWorkspace: boolean;
        guardrails: Partial<OrgGuardrailConfig>;
      }>;
    }>,
  ): StudioSettings {
    const previous = this.getSettings();
    const mergedTaskRouting =
      patch.taskRouting !== undefined
        ? normalizeTaskTypeRoutingConfig({
            ...previous.taskRouting,
            ...patch.taskRouting,
          })
        : undefined;
    const mergedFallbackPolicy =
      patch.modelFallbackPolicy !== undefined
        ? normalizeModelFallbackPolicy({
            ...previous.modelFallbackPolicy,
            ...patch.modelFallbackPolicy,
            ...(patch.modelFallbackPolicy.preMergeReviewMode === undefined &&
            typeof patch.modelFallbackPolicy.autoPreMergeReviewEnabled === "boolean"
              ? {
                  preMergeReviewMode: patch.modelFallbackPolicy.autoPreMergeReviewEnabled
                    ? "all"
                    : "off",
                }
              : {}),
          })
        : undefined;
    const upgradingToV3 =
      patch.modelPool !== undefined || patch.dispatchSchemaVersion === 3;
    const upgradingToV2 =
      !upgradingToV3 &&
      (patch.dispatchSchemaVersion === 2 ||
        patch.capabilityPools !== undefined ||
        patch.activityRouting !== undefined ||
        patch.dispatchPreset !== undefined);
    const effectiveSchemaVersion: 1 | 2 | 3 = upgradingToV3
      ? 3
      : previous.dispatchSchemaVersion === 3
        ? 3
        : patch.dispatchSchemaVersion === 2 || upgradingToV2
          ? 2
          : previous.dispatchSchemaVersion;
    const nextModelPool: ModelPoolConfig | undefined =
      patch.modelPool !== undefined
        ? normalizeModelPoolConfig(patch.modelPool)
        : upgradingToV3 && previous.dispatchSchemaVersion < 3
          ? previous.modelPool
          : undefined;
    const effectivePoolForValidation = nextModelPool ?? previous.modelPool;
    if (effectiveSchemaVersion === 3) {
      if (patch.dispatcherModel !== undefined && patch.dispatcherModel.trim()) {
        const checkProv = patch.dispatcherAgent?.trim() || previous.dispatcherAgent;
        if (!isModelSelectedInPool(effectivePoolForValidation, checkProv, patch.dispatcherModel)) {
          throw this.formatModelNotSelectedError(
            effectivePoolForValidation,
            checkProv,
            patch.dispatcherModel,
          );
        }
      }
      if (patch.workerModel !== undefined && patch.workerModel.trim()) {
        const checkProv = patch.workerAgent?.trim() || previous.workerAgent;
        if (!isModelSelectedInPool(effectivePoolForValidation, checkProv, patch.workerModel)) {
          throw this.formatModelNotSelectedError(
            effectivePoolForValidation,
            checkProv,
            patch.workerModel,
          );
        }
      }
    }
    const nextPreset: DispatchPreset | undefined =
      patch.dispatchPreset !== undefined
        ? patch.dispatchPreset
        : nextModelPool !== undefined
          ? nextModelPool.dispatchBias
          : undefined;
    const effectivePreset = nextPreset ?? previous.dispatchPreset;
    const mergedCatalogOverrides =
      patch.modelCatalogOverrides !== undefined
        ? normalizeModelCatalogOverrides({
            ...previous.modelCatalogOverrides,
            ...patch.modelCatalogOverrides,
          })
        : undefined;
    const mergedCapabilityPools =
      patch.capabilityPools !== undefined
        ? normalizeCapabilityPoolsConfig({
            ...previous.capabilityPools,
            ...patch.capabilityPools,
          })
        : upgradingToV2 && previous.dispatchSchemaVersion === 1
          ? previous.capabilityPools
          : undefined;
    const mergedActivityRouting =
      patch.activityRouting !== undefined
        ? normalizeActivityRoutingConfig(
            {
              ...previous.activityRouting,
              ...patch.activityRouting,
            },
            effectivePreset,
          )
        : upgradingToV2 && previous.dispatchSchemaVersion === 1
          ? previous.activityRouting
          : undefined;
    const mergedOrgSettings =
      patch.orgSettings !== undefined
        ? normalizeOrgSettings({
            ...previous.orgSettings,
            ...patch.orgSettings,
            featureFlags: {
              ...previous.orgSettings.featureFlags,
              ...(patch.orgSettings.featureFlags ?? {}),
            },
            guardrails: normalizeOrgGuardrailConfig({
              ...previous.orgSettings.guardrails,
              ...(patch.orgSettings.guardrails ?? {}),
            }),
          })
        : undefined;
    const nextSchemaVersion = upgradingToV3
      ? 3
      : patch.dispatchSchemaVersion !== undefined
        ? patch.dispatchSchemaVersion
        : upgradingToV2
          ? 2
          : undefined;

    const prevPinned = previous.modelPool.pinnedCoordinator ?? null;
    const nextPinned =
      nextModelPool !== undefined ? nextModelPool.pinnedCoordinator ?? null : prevPinned;
    const pinnedChanged =
      nextModelPool !== undefined &&
      ((prevPinned?.providerId ?? "") !== (nextPinned?.providerId ?? "") ||
        (prevPinned?.modelId ?? "") !== (nextPinned?.modelId ?? "") ||
        (prevPinned?.effort ?? "") !== (nextPinned?.effort ?? ""));

    const coordRule = patch.activityRouting?.dispatch_coordinate;
    const coordPref = coordRule?.preferredTarget;
    const derivedDispatcherAgent =
      patch.dispatcherAgent?.trim() ??
      (pinnedChanged && nextPinned?.providerId?.trim()
        ? nextPinned.providerId.trim()
        : !upgradingToV3 && previous.dispatchSchemaVersion < 3 && coordPref?.providerId?.trim()
          ? coordPref.providerId.trim()
          : undefined);
    const derivedDispatcherModel =
      patch.dispatcherModel !== undefined
        ? patch.dispatcherModel.trim()
        : pinnedChanged
          ? nextPinned?.modelId?.trim() ?? ""
          : !upgradingToV3 && previous.dispatchSchemaVersion < 3
            ? coordPref
              ? (coordPref.modelId ?? "").trim()
              : coordPref === null
                ? ""
                : undefined
            : undefined;
    const derivedDispatcherEffort =
      patch.dispatcherEffort !== undefined
        ? patch.dispatcherEffort.trim()
        : pinnedChanged
          ? nextPinned?.effort?.trim() ?? ""
          : !upgradingToV3 && previous.dispatchSchemaVersion < 3
            ? coordPref && coordPref.effort !== undefined
              ? coordPref.effort.trim()
              : coordPref === null
                ? ""
                : undefined
            : undefined;

    const firstCodingEntry = nextModelPool?.entries.find(
      (e) => e.cells.coding !== undefined,
    );
    const codingPrimary = patch.capabilityPools?.["coding:medium"]?.[0];
    const derivedWorkerAgent =
      patch.workerAgent?.trim() ??
      (nextModelPool !== undefined && patch.workerModel === undefined && firstCodingEntry
        ? firstCodingEntry.providerId
        : patch.workerModel === undefined && codingPrimary?.providerId?.trim()
          ? codingPrimary.providerId.trim()
          : undefined);
    const derivedWorkerModel =
      patch.workerModel !== undefined
        ? patch.workerModel.trim()
        : nextModelPool !== undefined && patch.workerAgent === undefined
          ? firstCodingEntry?.modelId ?? ""
          : patch.workerAgent === undefined && codingPrimary
            ? codingPrimary.modelId.trim()
            : undefined;
    const derivedWorkerEffort =
      patch.workerEffort !== undefined
        ? patch.workerEffort.trim()
        : nextModelPool !== undefined &&
            patch.workerAgent === undefined &&
            patch.workerModel === undefined
          ? firstCodingEntry?.defaultEffort?.trim() ?? ""
          : patch.workerAgent === undefined &&
              patch.workerModel === undefined &&
              codingPrimary
            ? (codingPrimary.effort ?? "").trim()
            : undefined;

    const { clauses, values } = buildUpdateSet([
      ["dispatcher_agent", derivedDispatcherAgent],
      ["dispatcher_model", derivedDispatcherModel],
      ["dispatcher_effort", derivedDispatcherEffort],
      ["worker_agent", derivedWorkerAgent],
      ["worker_model", derivedWorkerModel],
      ["worker_effort", derivedWorkerEffort],
      [
        "output_language",
        patch.outputLanguage !== undefined
          ? normalizeOutputLanguage(patch.outputLanguage)
          : undefined,
      ],
      ["trust_level", patch.trustLevel],
      ["max_auto_heal_rounds", patch.maxAutoHealRounds],
      [
        "fast_path_enabled",
        patch.fastPathEnabled !== undefined ? (patch.fastPathEnabled ? 1 : 0) : undefined,
      ],
      [
        "tier_t1_model",
        patch.tierT1Model !== undefined ? patch.tierT1Model.trim() : undefined,
      ],
      [
        "tier_t2_model",
        patch.tierT2Model !== undefined ? patch.tierT2Model.trim() : undefined,
      ],
      [
        "tier_t3_model",
        patch.tierT3Model !== undefined ? patch.tierT3Model.trim() : undefined,
      ],
      ["daily_budget_usd", patch.dailyBudgetUsd],
      ["worker_stall_timeout_sec", patch.workerStallTimeoutSec],
      ["evolution_mode", patch.evolutionMode],
      ["max_concurrent_workers", patch.maxConcurrentWorkers],
      [
        "merge_auto_l0",
        patch.mergeAutoL0 !== undefined ? (patch.mergeAutoL0 ? 1 : 0) : undefined,
      ],
      ["merge_strategy", patch.mergeStrategy],
      [
        "task_routing_json",
        mergedTaskRouting !== undefined ? JSON.stringify(mergedTaskRouting) : undefined,
      ],
      [
        "model_fallback_policy_json",
        mergedFallbackPolicy !== undefined
          ? JSON.stringify(mergedFallbackPolicy)
          : undefined,
      ],
      ["dispatch_schema_version", nextSchemaVersion],
      ["dispatch_preset", nextPreset],
      [
        "model_catalog_overrides_json",
        mergedCatalogOverrides !== undefined
          ? JSON.stringify(mergedCatalogOverrides)
          : undefined,
      ],
      [
        "capability_pools_json",
        mergedCapabilityPools !== undefined
          ? JSON.stringify(mergedCapabilityPools)
          : undefined,
      ],
      [
        "activity_routing_json",
        mergedActivityRouting !== undefined
          ? JSON.stringify(mergedActivityRouting)
          : undefined,
      ],
      [
        "model_pool_json",
        nextModelPool !== undefined ? JSON.stringify(nextModelPool) : undefined,
      ],
      [
        "org_settings_json",
        mergedOrgSettings !== undefined
          ? JSON.stringify(mergedOrgSettings)
          : undefined,
      ],
      ["updated_at", Date.now()],
    ]);
    if (values.length > 1) {
      this.db
        .prepare(`UPDATE studio_settings SET ${clauses.join(", ")} WHERE id = 'default'`)
        .run(...values);
    }
    // 清理未显式覆写、仅沿用旧全局总控设置的线程快照，使全局总控 CLI/模型修改立即在所有项目生效
    if (
      derivedDispatcherAgent !== undefined ||
      derivedDispatcherModel !== undefined
    ) {
      this.db
        .prepare(
          `UPDATE project_dispatch_threads
           SET dispatcher_agent = CASE WHEN dispatcher_agent = ? THEN NULL ELSE dispatcher_agent END,
               dispatcher_model = CASE WHEN COALESCE(dispatcher_model, '') = ? THEN NULL ELSE dispatcher_model END`,
        )
        .run(previous.dispatcherAgent, previous.dispatcherModel);
    }
    const next = this.getSettings();
    const coordinatorTargetChanged =
      previous.dispatcherAgent.trim() !== next.dispatcherAgent.trim() ||
      previous.dispatcherModel.trim() !== next.dispatcherModel.trim() ||
      previous.dispatcherEffort.trim() !== next.dispatcherEffort.trim();
    const outputLanguageChanged =
      previous.outputLanguage !== next.outputLanguage;
    this.schedulingOrchestrator.onSettingsUpdated({
      coordinatorTargetChanged,
      outputLanguageChanged,
    });
    return next;
  }

  getPendingCoordinatorSwitches(): PendingCoordinatorSwitch[] {
    return this.schedulingOrchestrator.listPendingCoordinatorSwitches();
  }

  getPendingCoordinatorSwitch(
    projectId: string,
  ): PendingCoordinatorSwitch | null {
    return this.schedulingOrchestrator.getCoordinatorRuntimeStatus(projectId)
      .pendingSwitch;
  }

  async getRuntimeStatus(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ): Promise<RuntimeStatus> {
    const status = await this.schedulingOrchestrator.getRuntimeStatus(forceRefresh);
    const settings = this.getSettings();
    const shouldFilter =
      (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
      !options?.includeUnselected;
    if (shouldFilter) {
      return {
        ...status,
        providers: filterProvidersToSelectedPool(status.providers, settings.modelPool),
      };
    }
    if (options?.includeUnselected) {
      return {
        ...status,
        providers: status.providers.map((p) => ({
          ...p,
          models: (p.models ?? []).map((m) => ({
            ...m,
            inPool: isModelSelectedInPool(settings.modelPool, p.id, m.id),
          })),
        })),
      };
    }
    return status;
  }

  async listRuntimeProviders(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ) {
    const result = await this.schedulingOrchestrator.listProviders(forceRefresh);
    const settings = this.getSettings();
    const shouldFilter =
      (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
      !options?.includeUnselected;
    if (shouldFilter) {
      return {
        ...result,
        providers: filterProvidersToSelectedPool(result.providers, settings.modelPool),
      };
    }
    if (options?.includeUnselected) {
      return {
        ...result,
        providers: result.providers.map((p) => ({
          ...p,
          models: (p.models ?? []).map((m) => ({
            ...m,
            inPool: isModelSelectedInPool(settings.modelPool, p.id, m.id),
          })),
        })),
      };
    }
    return result;
  }

  async getModelCatalog(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ): Promise<
    EffectiveModelCatalogResult & {
      dispatchSchemaVersion: 1 | 2 | 3;
      dispatchPreset: DispatchPreset;
      capabilityPools: NormalizedCapabilityPoolsConfig;
      activityRouting: NormalizedActivityRoutingConfig;
      modelPool: ModelPoolConfig;
      seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
      cooldowns: QuotaPoolCooldown[];
      poolBufferExhaustedKeys: string[];
      dailyBudgetExceeded: boolean;
      discoveredModels?: Array<
        EffectiveModelCatalogResult["models"][number] & {
          inPool: boolean;
          authStatus: "authenticated" | "unauthenticated" | "unknown";
          isFreeTier: boolean;
          isNew: boolean;
          defaultCells: Record<string, TaskDifficulty>;
        }
      >;
    }
  > {
    const settings = this.getSettings();
    const catalogBundle =
      await this.schedulingOrchestrator.getModelCatalogWithContext(forceRefresh);
    const { catalog, augmentedProviders, profilesByProvider, usageSummary } = catalogBundle;
    const effective = resolveEffectiveDispatchSettings(settings, augmentedProviders);
    const effectivePool =
      settings.dispatchSchemaVersion === 3
        ? settings.modelPool
        : effective.modelPool ?? DEFAULT_MODEL_POOL_CONFIG;
    const seededHint =
      effective.modelPoolMeta?.seededHint ??
      (settings.dispatchSchemaVersion === 3 ? "persisted" : "fresh_empty");
    const cooldowns = this.listQuotaCooldowns();
    const poolBufferExhaustedKeys = Array.from(
      computePoolBufferExhaustedKeys({
        providers: augmentedProviders,
        profilesByProvider,
        cooldowns: this.schedulingOrchestrator.getQuotaCooldownRegistry(),
        usageSummary,
        safetyBufferPercent: settings.modelFallbackPolicy.safetyBufferPercent,
      }),
    );
    const dailyBudgetExceeded =
      settings.dailyBudgetUsd > 0 &&
      getTodayStudioCostUsd(this.db) >= settings.dailyBudgetUsd;

    const shouldFilter =
      (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
      !options?.includeUnselected;

    const indexByKey = new Map<string, number>();
    effectivePool.entries.forEach((e, idx) => {
      indexByKey.set(
        `${e.providerId.trim().toLowerCase()}::${e.modelId.trim().toLowerCase()}`,
        idx,
      );
    });

    const filteredProviders = shouldFilter
      ? filterProvidersToSelectedPool(augmentedProviders, effectivePool).map((p) => {
          const orig = catalog.providers.find((cp) => cp.id === p.id);
          return {
            ...(orig ?? {
              id: p.id,
              displayName: p.displayName,
              available: p.available,
              version: p.version ?? null,
              supportsHttpMcp: Boolean(p.supportsHttpMcp),
              supportsStdioMcp: Boolean(p.supportsStdioMcp),
              supportsImagePrompt: Boolean(p.supportsImagePrompt),
              supportsEffort: Boolean(p.supportsEffort),
              capabilities: p.capabilities ?? [],
            }),
            defaultModelId: p.defaultModelId ?? null,
            modelCount: (p.models ?? []).length,
          };
        })
      : catalog.providers;

    const filteredModels = shouldFilter
      ? catalog.models
          .filter((m) =>
            indexByKey.has(
              `${m.providerId.trim().toLowerCase()}::${m.modelId.trim().toLowerCase()}`,
            ),
          )
          .sort((a, b) => {
            const ia =
              indexByKey.get(
                `${a.providerId.trim().toLowerCase()}::${a.modelId.trim().toLowerCase()}`,
              ) ?? 9999;
            const ib =
              indexByKey.get(
                `${b.providerId.trim().toLowerCase()}::${b.modelId.trim().toLowerCase()}`,
              ) ?? 9999;
            return ia - ib;
          })
      : catalog.models;

    const discoveredModels = options?.includeUnselected
      ? catalog.models.map((entry) => {
          const prov = augmentedProviders.find((p) => p.id === entry.providerId);
          const rawModel = prov?.models?.find(
            (m) => m.id.toLowerCase() === entry.modelId.toLowerCase(),
          ) ?? { id: entry.modelId, name: entry.displayName };
          const inPool = indexByKey.has(
            `${entry.providerId.trim().toLowerCase()}::${entry.modelId.trim().toLowerCase()}`,
          );
          const draft = buildDefaultMatrixEntry({
            providerId: entry.providerId,
            model: rawModel,
            cliCapabilities:
              catalog.providers.find((cp) => cp.id === entry.providerId)
                ?.capabilities ??
              prov?.capabilities ??
              [],
          });
          return {
            ...entry,
            inPool,
            authStatus: rawModel.authStatus ?? "unknown",
            isFreeTier: entry.defaultTier === "free",
            isNew:
              !inPool &&
              settings.dispatchSchemaVersion === 3 &&
              effectivePool.entries.length > 0,
            defaultCells: draft.cells,
          };
        })
      : undefined;

    return {
      ...catalog,
      providers: filteredProviders,
      models: filteredModels,
      dispatchSchemaVersion: settings.dispatchSchemaVersion,
      dispatchPreset: settings.dispatchPreset,
      capabilityPools: settings.capabilityPools,
      activityRouting: settings.activityRouting,
      modelPool: effectivePool,
      seededHint,
      cooldowns,
      poolBufferExhaustedKeys,
      dailyBudgetExceeded,
      ...(discoveredModels !== undefined ? { discoveredModels } : {}),
    };
  }

  async updateModelCatalogOverrides(input: {
    overrides?: Record<string, ModelCatalogOverride | null>;
    replaceAll?: boolean;
  }): Promise<
    EffectiveModelCatalogResult & {
      dispatchSchemaVersion: 1 | 2 | 3;
      dispatchPreset: DispatchPreset;
      capabilityPools: NormalizedCapabilityPoolsConfig;
      activityRouting: NormalizedActivityRoutingConfig;
      modelPool: ModelPoolConfig;
      seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
      cooldowns: QuotaPoolCooldown[];
      poolBufferExhaustedKeys: string[];
      dailyBudgetExceeded: boolean;
      ignoredUnpooledKeys?: string[];
    }
  > {
    const previous = this.getSettings();
    if (previous.dispatchSchemaVersion === 3) {
      const { augmentedProviders } =
        await this.schedulingOrchestrator.getModelCatalogWithContext(false);
      const ignoredUnpooledKeys: string[] = [];
      let entries: ModelPoolEntry[] = previous.modelPool.entries.map((e) => ({
        ...e,
        cells: { ...e.cells },
        ...(e.meta ? { meta: { ...e.meta } } : {}),
      }));
      const coreSet = new Set<string>(MATRIX_CORE_CAPABILITIES);
      const tierToDiff = (t: ProtocolModelTier | undefined): TaskDifficulty =>
        t === "high" ? "high" : t === "low" || t === "free" ? "low" : "medium";

      for (const [rawKey, val] of Object.entries(input.overrides ?? {})) {
        const cleanKey = rawKey.trim();
        if (!cleanKey || !cleanKey.includes("::")) continue;
        const idx = entries.findIndex(
          (e) => buildModelCatalogKey(e.providerId, e.modelId).toLowerCase() === cleanKey.toLowerCase(),
        );
        if (idx === -1) {
          ignoredUnpooledKeys.push(cleanKey);
          continue;
        }
        const existing = entries[idx]!;
        if (val === null) {
          const prov = augmentedProviders.find((p) => p.id === existing.providerId);
          const rawModel = prov?.models?.find(
            (m) => m.id.toLowerCase() === existing.modelId.toLowerCase(),
          ) ?? { id: existing.modelId, name: existing.modelId };
          const reset = buildDefaultMatrixEntry({
            providerId: existing.providerId,
            model: rawModel,
            cliCapabilities: prov?.capabilities ?? [],
          });
          entries[idx] = {
            ...existing,
            cells: reset.cells,
            meta: undefined,
          };
          continue;
        }
        if (val.enabled === false) {
          entries = entries.filter((_, i) => i !== idx);
          continue;
        }
        const nextCells: Record<string, TaskDifficulty> = { ...existing.cells };
        const nextMeta = { ...(existing.meta ?? {}) };
        if (val.capabilities) {
          const desired = new Set(val.capabilities);
          for (const coreCol of MATRIX_CORE_CAPABILITIES) {
            if (!desired.has(coreCol)) {
              delete nextCells[coreCol];
            } else if (nextCells[coreCol] === undefined) {
              nextCells[coreCol] = tierToDiff(
                val.capabilityTiers?.[coreCol] ?? val.defaultTier,
              );
            }
          }
          for (const cap of desired) {
            if (!coreSet.has(cap) && (cap.startsWith("custom:") || cap.startsWith("ext:"))) {
              nextCells[cap] = tierToDiff(
                val.capabilityTiers?.[cap] ?? val.defaultTier,
              );
            }
          }
          nextMeta.toolCalling = desired.has("tool_calling");
          nextMeta.longContext = desired.has("long_context");
          nextMeta.fastLowCost = desired.has("fast_low_cost");
        }
        if (val.defaultTier) {
          const d = tierToDiff(val.defaultTier);
          for (const ck of Object.keys(nextCells)) {
            nextCells[ck] = d;
          }
        }
        if (val.capabilityTiers) {
          for (const [ck, tv] of Object.entries(val.capabilityTiers)) {
            if (
              coreSet.has(ck) ||
              ck.startsWith("custom:") ||
              ck.startsWith("ext:")
            ) {
              nextCells[ck] = tierToDiff(tv);
            }
          }
        }
        if (val.contextWindowK !== undefined) {
          nextMeta.contextWindowK = val.contextWindowK;
        }
        entries[idx] = {
          ...existing,
          cells: nextCells,
          ...(Object.keys(nextMeta).length > 0 ? { meta: nextMeta } : {}),
        };
      }
      const nextPool: ModelPoolConfig = normalizeModelPoolConfig({
        ...previous.modelPool,
        entries,
      });
      this.db
        .prepare(
          "UPDATE studio_settings SET model_pool_json = ?, updated_at = ? WHERE id = 'default'",
        )
        .run(JSON.stringify(nextPool), Date.now());
      const updated = await this.getModelCatalog(false);
      return { ...updated, ignoredUnpooledKeys };
    }

    const nextRaw: Record<string, unknown> = input.replaceAll
      ? {}
      : { ...previous.modelCatalogOverrides };
    for (const [key, val] of Object.entries(input.overrides ?? {})) {
      const cleanKey = key.trim();
      if (!cleanKey || !cleanKey.includes("::")) continue;
      if (val === null) {
        delete nextRaw[cleanKey];
      } else {
        nextRaw[cleanKey] = val;
      }
    }
    const normalized = normalizeModelCatalogOverrides(nextRaw);
    this.db
      .prepare(
        "UPDATE studio_settings SET model_catalog_overrides_json = ?, updated_at = ? WHERE id = 'default'",
      )
      .run(JSON.stringify(normalized), Date.now());
    return this.getModelCatalog(false);
  }

  async simulateDispatch(
    request: DispatchRequest,
    options?: {
      simulateCooledPools?: string[];
      dailyBudgetExceeded?: boolean;
      modelPoolOverride?: ModelPoolConfig;
    },
  ): Promise<DispatchDecisionRecord> {
    return this.schedulingOrchestrator.simulateDispatch(request, options);
  }

  listQuotaCooldowns(): QuotaPoolCooldown[] {
    return this.schedulingOrchestrator.listQuotaCooldowns();
  }

  clearQuotaCooldown(poolKey: string): boolean {
    return this.schedulingOrchestrator.clearQuotaCooldown(poolKey);
  }

  private ensureThread(projectId: string): ProjectDispatchThread {
    this.projectService.requireProjectById(projectId);
    const row = this.db
      .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as ThreadRow | undefined;
    if (row) {
      return mapThreadRow(row);
    }
    const bindingRow = this.db
      .prepare(
        "SELECT local_path FROM runner_project_bindings WHERE project_id = ? AND enabled = 1 ORDER BY is_primary DESC LIMIT 1",
      )
      .get(projectId) as { local_path: string } | undefined;

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO project_dispatch_threads (
          project_id, orca_environment, orca_repo_id, orca_repo_path, orca_run_id,
          dispatcher_agent, dispatcher_model, status, active_goal, latest_digest, last_error, created_at, updated_at
        ) VALUES (?, 'local', NULL, ?, NULL, NULL, NULL, 'idle', '', '', NULL, ?, ?)`,
      )
      .run(
        projectId,
        bindingRow?.local_path ?? null,
        now,
        now,
      );

    return this.ensureThread(projectId);
  }

  private enrichProjectThread(
    thread: ProjectDispatchThread,
    settings: StudioSettings,
  ): ProjectDispatchThread {
    const coordRuntime = resolveCoordinatorRuntime(thread, settings);
    const runtimeStatus =
      this.schedulingOrchestrator.getCoordinatorRuntimeStatus(thread.projectId);
    const activeRun = runtimeStatus.activeRun;
    const pendingSwitch = runtimeStatus.pendingSwitch;
    if (activeRun) {
      const runningModel = activeRun.modelId ?? activeRun.resolvedModelId;
      return {
        ...thread,
        effectiveDispatcherAgent: activeRun.providerId,
        effectiveDispatcherModel: runningModel,
        effectiveDispatcherModelLabel: runningModel || "默认模型",
        dispatcherModelSource: coordRuntime.modelSource,
        pendingCoordinatorSwitch: pendingSwitch,
      };
    }
    return {
      ...thread,
      effectiveDispatcherAgent: coordRuntime.agentId,
      effectiveDispatcherModel: coordRuntime.modelId,
      effectiveDispatcherModelLabel: coordRuntime.effectiveModelLabel,
      dispatcherModelSource: coordRuntime.modelSource,
      pendingCoordinatorSwitch: pendingSwitch,
    };
  }

  updateProjectThreadSettings(
    projectId: string,
    patch: Partial<{
      dispatcherAgent: string | null;
      dispatcherModel: string | null;
      status: DispatchThreadStatus;
    }>,
  ): ProjectDispatchThread {
    const settings = this.getSettings();
    const prevThread = this.ensureThread(projectId);
    if (
      settings.dispatchSchemaVersion === 3 &&
      (patch.dispatcherAgent !== undefined || patch.dispatcherModel !== undefined)
    ) {
      const nextAgent =
        patch.dispatcherAgent !== undefined
          ? patch.dispatcherAgent?.trim() ?? ""
          : prevThread.dispatcherAgent?.trim() ?? "";
      const nextModel =
        patch.dispatcherModel !== undefined
          ? patch.dispatcherModel?.trim() ?? ""
          : prevThread.dispatcherModel?.trim() ?? "";
      if (nextAgent || nextModel) {
        const effAgent = nextAgent || settings.dispatcherAgent;
        if (!isTargetAllowedByPool(settings.modelPool, effAgent, nextModel)) {
          throw this.formatModelNotSelectedError(
            settings.modelPool,
            effAgent,
            nextModel,
          );
        }
      }
    }
    const prevRuntime = resolveCoordinatorRuntime(prevThread, settings);
    const { clauses, values } = buildUpdateSet([
      ["dispatcher_agent", patch.dispatcherAgent],
      ["dispatcher_model", patch.dispatcherModel],
      ["status", patch.status],
      ["updated_at", Date.now()],
    ]);
    if (values.length > 1) {
      this.db
        .prepare(
          `UPDATE project_dispatch_threads SET ${clauses.join(", ")} WHERE project_id = ?`,
        )
        .run(...values, projectId);
      const updated = this.ensureThread(projectId);
      if (
        patch.dispatcherAgent !== undefined ||
        patch.dispatcherModel !== undefined
      ) {
        const nextRuntime = resolveCoordinatorRuntime(updated, settings);
        this.schedulingOrchestrator.onProjectThreadSettingsUpdated(projectId, {
          previousCoordinator: {
            providerId: prevRuntime.agentId,
            modelId: prevRuntime.modelId,
          },
          nextCoordinator: {
            providerId: nextRuntime.agentId,
            modelId: nextRuntime.modelId,
          },
        });
      }
      this.broadcastUpdate(projectId);
      return this.enrichProjectThread(updated, settings);
    }
    return this.enrichProjectThread(prevThread, settings);
  }

  async createCraftProject(
    input: {
      name?: string;
      idea: string;
      engineType?: ProjectEngineType;
      genre?: StarterGameGenre;
      artStyle?: string;
      localPath?: string;
      parentDir?: string;
      orgTemplateSlug?: string | null;
      autoStart?: boolean;
    },
    userId: string,
  ): Promise<{
    projectId: string;
    thread: ProjectDispatchThread;
    userMessage: DispatchMessage | null;
  }> {
    const cleanName =
      input.name?.trim() || input.idea.trim().slice(0, 18) || "新游戏";
    const engineType: ProjectEngineType = input.engineType ?? "web";
    const gamesRoot = input.parentDir?.trim()
      ? resolveValidatedParentDir(input.parentDir)
      : path.join(this.config.dataDir, "games");
    const baseSlug = slugifyName(cleanName);
    let slug = baseSlug;
    let idx = 2;
    while (
      this.projectService.getProjectBySlug(slug) ||
      (!input.localPath?.trim() && fs.existsSync(path.join(gamesRoot, slug)))
    ) {
      slug = `${baseSlug}-${idx}`;
      idx += 1;
    }

    let resolvedDir = input.localPath?.trim()
      ? path.resolve(input.localPath.trim())
      : path.join(gamesRoot, slug);
    let starterWebDir: string | undefined;

    if (engineType === "web" && !input.localPath?.trim()) {
      const scaffolded = scaffoldStarterWebGame({
        gamesRoot,
        slug,
        name: cleanName,
        idea: input.idea,
        genre: input.genre ?? inferStarterGenre(cleanName, input.idea),
        artStyle: input.artStyle,
      });
      resolvedDir = scaffolded.dirPath;
      starterWebDir = scaffolded.dirPath;
    } else if (!input.localPath?.trim()) {
      fs.mkdirSync(resolvedDir, { recursive: true });
      applyWorkspaceStandardization(resolvedDir, {
        mode: "non_destructive",
        projectName: cleanName,
        engineType,
      });
    } else {
      fs.mkdirSync(resolvedDir, { recursive: true });
      const isExistingGitRepo = fs.existsSync(path.join(resolvedDir, ".git"));
      if (
        !isExistingGitRepo &&
        !fs.existsSync(path.join(resolvedDir, "README.md"))
      ) {
        fs.writeFileSync(
          path.join(resolvedDir, "README.md"),
          `# ${cleanName}\n\n${input.idea.trim()}\n`,
          "utf8",
        );
      }
    }

    const projectSettings: Record<string, unknown> = {};
    if (starterWebDir) {
      projectSettings.starterWebDir = starterWebDir;
    }
    if (!input.localPath?.trim()) {
      projectSettings.workspaceParentDir = gamesRoot;
    }

    const project = this.projectService.createProject({
      slug,
      name: cleanName,
      description: input.idea.trim().slice(0, 240),
      engineType,
      settings: projectSettings,
    });
    this.authService.grantProjectAccessIfScoped(userId, project.id);
    this.onProjectCreated?.(project.id, userId, input.orgTemplateSlug);

    this.ensureThread(project.id);
    this.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET orca_repo_path = ?, active_goal = ?, updated_at = ?
         WHERE project_id = ?`,
      )
      .run(resolvedDir, input.idea.trim(), Date.now(), project.id);

    const inspection = scanLocalProject(resolvedDir, true);
    if (inspection.discoveredSkills.length > 0) {
      this.skillService.upsertLocalSyncedSkills(
        project.id,
        inspection.discoveredSkills,
      );
    }

    let userMessage: DispatchMessage | null = null;
    if (input.autoStart !== false && input.idea.trim()) {
      try {
        const sent = this.sendUserMessage(project.id, input.idea.trim());
        userMessage = sent.userMessage;
      } catch {
        userMessage = null;
      }
    }

    return {
      projectId: project.id,
      thread: this.ensureThread(project.id),
      userMessage,
    };
  }

  async bindLocalWorkspace(
    projectId: string,
    localPath: string,
    activeGoal?: string,
  ): Promise<ProjectDispatchThread> {
    const resolvedDir = path.resolve(localPath.trim());
    this.ensureThread(projectId);
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET orca_repo_path = ?,
             active_goal = COALESCE(?, active_goal),
             updated_at = ?
         WHERE project_id = ?`,
      )
      .run(resolvedDir, activeGoal?.trim() || null, now, projectId);

    const inspection = scanLocalProject(resolvedDir, true);
    if (inspection.discoveredSkills.length > 0) {
      this.skillService.upsertLocalSyncedSkills(
        projectId,
        inspection.discoveredSkills,
      );
    }

    this.broadcastUpdate(projectId);
    return this.ensureThread(projectId);
  }

  getOverview(allowedProjectIds: Set<string> | null = null): DispatchOverview {
    reconcileStaleDecisionCards(this.db);
    reconcileGlobalDecisionCards(this.db);
    ensureGlobalThreadRow(this.db);
    const settings = this.getSettings();
    const allProjects = this.projectService.listProjects().filter((project) => {
      if (!allowedProjectIds) return true;
      return allowedProjectIds.has(project.id);
    });

    const items: DispatchProjectOverviewItem[] = [];
    const pendingDecisions: PendingDecisionItem[] = [];

    for (const project of allProjects) {
      const thread = this.ensureThread(project.id);
      const counts = this.db
        .prepare(
          `SELECT
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status IN ('queued','starting','running','needs_input')) AS active_workers,
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status IN ('starting','running')) AS running_jobs,
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status = 'queued') AS queued_jobs,
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status IN ('needs_input','failed')) AS attention_jobs,
            (SELECT COUNT(*) FROM dispatch_messages WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision') AS pending_decisions,
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL) AS total_jobs,
            (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status = 'done') AS done_jobs,
            (SELECT COUNT(*) FROM task_reports WHERE project_id = ?) AS report_count`,
        )
        .get(
          project.id,
          project.id,
          project.id,
          project.id,
          project.id,
          project.id,
          project.id,
          project.id,
        ) as {
        active_workers: number;
        running_jobs: number;
        queued_jobs: number;
        attention_jobs: number;
        pending_decisions: number;
        total_jobs: number;
        done_jobs: number;
        report_count: number;
      };

      let computedStatus: DispatchThreadStatus = thread.status;
      if (counts.pending_decisions > 0) {
        computedStatus = "needs_you";
      } else if (counts.active_workers > 0 && computedStatus === "idle") {
        computedStatus = "working";
      }

      items.push({
        projectId: project.id,
        projectName: project.name,
        slug: project.slug,
        engineType: project.engineType,
        status: computedStatus,
        activeWorkersCount: counts.active_workers,
        totalJobsCount: counts.total_jobs,
        doneJobsCount: counts.done_jobs,
        pendingDecisionCount: counts.pending_decisions,
        runningCount: counts.running_jobs,
        queuedCount: counts.queued_jobs,
        attentionCount: Math.max(counts.pending_decisions, counts.attention_jobs),
        reportCount: counts.report_count,
        activeGoal: thread.activeGoal,
        latestDigest: thread.latestDigest,
        repoPath: thread.orcaRepoPath,
        dispatcherAgent: thread.dispatcherAgent || settings.dispatcherAgent,
        dispatcherModel: thread.dispatcherModel ?? settings.dispatcherModel,
        updatedAt: thread.updatedAt,
      });

      const decisionRows = this.db
        .prepare(
          `SELECT * FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
           ORDER BY created_at DESC`,
        )
        .all(project.id) as DispatchMessageRow[];

      for (const row of decisionRows) {
        const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
        const rawOpts = Array.isArray(payload.options) ? payload.options : [];
        const isMerge = payload.mergeQueueDecision === true;
        pendingDecisions.push({
          messageId: row.id,
          projectId: project.id,
          projectName: project.name,
          scope: "project",
          title:
            typeof payload.title === "string" && payload.title.trim()
              ? payload.title.trim()
              : "需要你的确认",
          question:
            typeof payload.question === "string" && payload.question.trim()
              ? payload.question.trim()
              : row.content_md,
          options: rawOpts
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
            .map((o, idx) => ({
              id: typeof o.id === "string" ? o.id : `opt_${idx + 1}`,
              label: typeof o.label === "string" ? o.label : `选项 ${idx + 1}`,
              description:
                typeof o.description === "string" ? o.description : undefined,
            })),
          ...(isMerge
            ? {
                mergeQueueDecision: true,
                conflictingFiles: Array.isArray(payload.conflictingFiles)
                  ? payload.conflictingFiles.filter(
                      (f): f is string => typeof f === "string",
                    )
                  : undefined,
                worktreePath:
                  typeof payload.worktreePath === "string"
                    ? payload.worktreePath
                    : null,
                mergeConflictBrief: isMergeConflictBrief(payload.mergeConflictBrief)
                  ? payload.mergeConflictBrief
                  : undefined,
              }
            : {}),
          createdAt: row.created_at,
        });
      }
    }

    // Standalone global coordinator decision cards (e.g. project disambiguation)
    const standaloneGlobalDecisions = this.db
      .prepare(
        `SELECT id, content_md, payload_json, created_at
         FROM studio_dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'
           AND linked_project_message_id IS NULL
         ORDER BY created_at DESC`,
      )
      .all() as Array<{
      id: string;
      content_md: string;
      payload_json: string;
      created_at: number;
    }>;

    for (const row of standaloneGlobalDecisions) {
      const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
      const rawOpts = Array.isArray(payload.options) ? payload.options : [];
      const isMerge = payload.mergeQueueDecision === true;
      pendingDecisions.push({
        messageId: row.id,
        projectId: STUDIO_GLOBAL_SCOPE_ID,
        projectName: "工作室通用",
        scope: "global",
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : "通用调度需要你的确认",
        question:
          typeof payload.question === "string" && payload.question.trim()
            ? payload.question.trim()
            : row.content_md,
        options: rawOpts
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
          .map((o, idx) => ({
            id: typeof o.id === "string" ? o.id : `opt_${idx + 1}`,
            label: typeof o.label === "string" ? o.label : `选项 ${idx + 1}`,
            description:
              typeof o.description === "string" ? o.description : undefined,
          })),
        ...(isMerge
          ? {
              mergeQueueDecision: true,
              conflictingFiles: Array.isArray(payload.conflictingFiles)
                ? payload.conflictingFiles.filter(
                    (f): f is string => typeof f === "string",
                  )
                : undefined,
              worktreePath:
                typeof payload.worktreePath === "string"
                  ? payload.worktreePath
                  : null,
              mergeConflictBrief: isMergeConflictBrief(payload.mergeConflictBrief)
                ? payload.mergeConflictBrief
                : undefined,
            }
          : {}),
        createdAt: row.created_at,
      });
    }

    items.sort((a, b) => {
      const rank = (s: DispatchThreadStatus): number =>
        s === "needs_you" ? 0 : s === "working" || s === "planning" ? 1 : s === "new_outcome" ? 2 : 3;
      const diff = rank(a.status) - rank(b.status);
      return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
    });

    pendingDecisions.sort((a, b) => b.createdAt - a.createdAt);

    const pendingEvolutions = this.evolutionService
      .listProposals({ status: "draft" })
      .filter((p) => !allowedProjectIds || !p.projectId || allowedProjectIds.has(p.projectId));

    const globalRow = this.db
      .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
      .get() as {
      status: StudioGlobalThreadStatus;
      active_goal: string;
      latest_digest: string;
      updated_at: number;
    };
    const globalPendingCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM studio_dispatch_messages
           WHERE kind = 'decision_card' AND status = 'pending_decision'`,
        )
        .get() as { cnt: number }
    ).cnt;

    return {
      projects: items,
      pendingDecisions,
      pendingEvolutionCount: pendingEvolutions.length,
      pendingEvolutions,
      globalThread: {
        status: globalRow.status,
        activeGoal: globalRow.active_goal,
        latestDigest: globalRow.latest_digest,
        pendingDecisionCount: globalPendingCount,
        updatedAt: globalRow.updated_at,
      },
    };
  }

  getGlobalBoard(
    allowedProjectIds: Set<string> | null,
    query?: Partial<StudioGlobalBoardQuery>,
    actorMemberId?: string | null,
  ): StudioGlobalBoardResponse {
    return this.globalBoardService.getGlobalBoard(allowedProjectIds, query, actorMemberId);
  }

  private mapGlobalMessageRow(row: {
    id: string;
    role: DispatchMessageRole;
    kind: DispatchMessageKind;
    content_md: string;
    payload_json: string;
    target_project_ids_json: string;
    linked_project_id: string | null;
    linked_project_message_id: string | null;
    status: DispatchMessageStatus;
    decision_choice: string | null;
    created_at: number;
    resolved_at: number | null;
  }): StudioGlobalDispatchMessage {
    return {
      id: row.id,
      role: row.role,
      kind: row.kind,
      contentMd: row.content_md,
      payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      targetProjectIds: parseJson<string[]>(row.target_project_ids_json, []),
      linkedProjectId: row.linked_project_id,
      linkedProjectMessageId: row.linked_project_message_id,
      status: row.status,
      decisionChoice: row.decision_choice,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    };
  }

  private ensureGlobalThread(settings?: StudioSettings): StudioGlobalDispatchThread {
    ensureGlobalThreadRow(this.db);
    const resolvedSettings = settings ?? this.getSettings();
    const row = this.db
      .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
      .get() as {
      id: "global";
      dispatcher_agent: string | null;
      dispatcher_model: string | null;
      status: StudioGlobalThreadStatus;
      active_goal: string;
      latest_digest: string;
      last_error: string | null;
      created_at: number;
      updated_at: number;
    };
    const coordRuntime = resolveCoordinatorRuntime(
      {
        dispatcherAgent: row.dispatcher_agent,
        dispatcherModel: row.dispatcher_model,
      },
      resolvedSettings,
    );
    const runtimeStatus =
      this.schedulingOrchestrator.getCoordinatorRuntimeStatus("__studio_global__");
    const activeRun = runtimeStatus.activeRun;
    const runningModel = activeRun
      ? activeRun.modelId ?? activeRun.resolvedModelId
      : null;
    return {
      id: "global",
      dispatcherAgent: row.dispatcher_agent,
      dispatcherModel: row.dispatcher_model,
      effectiveDispatcherAgent: activeRun
        ? activeRun.providerId
        : coordRuntime.agentId,
      effectiveDispatcherModel: activeRun
        ? runningModel
        : coordRuntime.modelId,
      effectiveDispatcherModelLabel: activeRun
        ? runningModel || "默认模型"
        : coordRuntime.effectiveModelLabel,
      dispatcherModelSource: coordRuntime.modelSource,
      pendingCoordinatorSwitch: runtimeStatus.pendingSwitch,
      status: row.status,
      activeGoal: row.active_goal,
      latestDigest: row.latest_digest,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private filterGlobalMessagesByAccess(
    messages: StudioGlobalDispatchMessage[],
    allowedProjectIds: Set<string> | null,
  ): StudioGlobalDispatchMessage[] {
    if (!allowedProjectIds) return messages;
    return messages.map((msg) => {
      if (msg.kind === "progress_capsule" && Array.isArray(msg.payload.jobs)) {
        const jobs = (msg.payload.jobs as Array<Record<string, unknown>>).filter(
          (j) => typeof j.projectId !== "string" || allowedProjectIds.has(j.projectId),
        );
        return { ...msg, payload: { ...msg.payload, jobs } };
      }
      return msg;
    });
  }

  private getGlobalUserMessageOutline(): DispatchOutlineItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, content_md, payload_json, created_at
         FROM studio_dispatch_messages
         WHERE role = 'user'
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all() as Array<{
      id: string;
      content_md: string;
      payload_json: string;
      created_at: number;
    }>;

    return rows.map((row, index) => {
      const cleaned = row.content_md.trim();
      let previewSource = cleaned;
      if (!previewSource) {
        const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
        const attachments = Array.isArray(payload.attachments)
          ? (payload.attachments as Array<{ name?: string }>)
              .filter((a) => typeof a?.name === "string" && a.name.trim())
              .map((a) => ({ name: a.name!.trim() }))
          : [];
        previewSource =
          attachments.length > 0
            ? formatDispatchAttachmentSummary(attachments)
            : "(空消息)";
      }
      return {
        id: row.id,
        turnIndex: index + 1,
        preview: formatOutlinePreview(previewSource),
        createdAt: row.created_at,
      };
    });
  }

  getGlobalThreadState(
    allowedProjectIds: Set<string> | null,
    options?: { messageLimit?: number },
  ): StudioGlobalDispatchState {
    reconcileStaleDecisionCards(this.db);
    reconcileGlobalDecisionCards(this.db);
    this.schedulingOrchestrator.syncGlobalThreadState();
    const thread = this.ensureGlobalThread();
    const totalCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM studio_dispatch_messages")
        .get() as { count: number }
    ).count;

    type GlobalMsgRow = {
      _rowid: number;
      id: string;
      role: DispatchMessageRole;
      kind: DispatchMessageKind;
      content_md: string;
      payload_json: string;
      target_project_ids_json: string;
      linked_project_id: string | null;
      linked_project_message_id: string | null;
      status: DispatchMessageStatus;
      decision_choice: string | null;
      created_at: number;
      resolved_at: number | null;
    };

    let messageRows: GlobalMsgRow[];
    let hasMoreOlder = false;
    if (options?.messageLimit !== undefined) {
      const limit = options.messageLimit;
      const descRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(limit + 1) as GlobalMsgRow[];
      hasMoreOlder = descRows.length > limit;
      messageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
      messageRows.reverse();
    } else {
      messageRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
           ORDER BY created_at ASC, rowid ASC`,
        )
        .all() as GlobalMsgRow[];
    }

    const messages = this.filterGlobalMessagesByAccess(
      messageRows.map((r) => this.mapGlobalMessageRow(r)),
      allowedProjectIds,
    );
    const pendingDecisionIds = (
      this.db
        .prepare(
          `SELECT id FROM studio_dispatch_messages
           WHERE kind = 'decision_card' AND status = 'pending_decision'
           ORDER BY created_at DESC`,
        )
        .all() as Array<{ id: string }>
    ).map((r) => r.id);

    return {
      thread,
      messages,
      messagePagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer: false,
        oldestCursor:
          messageRows.length > 0 ? formatDispatchCursor(messageRows[0]!) : null,
        newestCursor:
          messageRows.length > 0
            ? formatDispatchCursor(messageRows[messageRows.length - 1]!)
            : null,
      },
      userMessageOutline: this.getGlobalUserMessageOutline(),
      pendingDecisionIds,
    };
  }

  private resolveGlobalMessageAnchor(cursor: string): {
    _rowid: number;
    created_at: number;
  } {
    let anchor: { _rowid: number; created_at: number } | undefined;
    const cursorMatch = /^(-?\d+):(\d+)$/.exec(cursor);
    if (cursorMatch) {
      const parsedCreatedAt = Number(cursorMatch[1]);
      const parsedRowId = Number(cursorMatch[2]);
      if (
        Number.isSafeInteger(parsedCreatedAt) &&
        Number.isSafeInteger(parsedRowId) &&
        parsedRowId > 0
      ) {
        anchor = this.db
          .prepare(
            `SELECT rowid AS _rowid, created_at
             FROM studio_dispatch_messages
             WHERE created_at = ? AND rowid = ? LIMIT 1`,
          )
          .get(parsedCreatedAt, parsedRowId) as
          | { _rowid: number; created_at: number }
          | undefined;
      }
    } else {
      anchor = this.db
        .prepare(
          `SELECT rowid AS _rowid, created_at FROM studio_dispatch_messages WHERE id = ? LIMIT 1`,
        )
        .get(cursor) as { _rowid: number; created_at: number } | undefined;
    }
    if (!anchor) {
      throw new ServiceError(`Invalid pagination cursor '${cursor}'`, 400, "INVALID_CURSOR");
    }
    return anchor;
  }

  listGlobalDispatchMessages(
    allowedProjectIds: Set<string> | null,
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ): StudioGlobalDispatchMessagesPage {
    reconcileStaleDecisionCards(this.db);
    reconcileGlobalDecisionCards(this.db);
    ensureGlobalThreadRow(this.db);
    const limit = options.limit ?? 30;
    const totalCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM studio_dispatch_messages")
        .get() as { count: number }
    ).count;

    type GlobalMsgRow = {
      _rowid: number;
      id: string;
      role: DispatchMessageRole;
      kind: DispatchMessageKind;
      content_md: string;
      payload_json: string;
      target_project_ids_json: string;
      linked_project_id: string | null;
      linked_project_message_id: string | null;
      status: DispatchMessageStatus;
      decision_choice: string | null;
      created_at: number;
      resolved_at: number | null;
    };

    if (options.aroundMessageId !== undefined) {
      const targetRow = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM studio_dispatch_messages WHERE id = ? LIMIT 1`,
        )
        .get(options.aroundMessageId) as GlobalMsgRow | undefined;
      if (!targetRow) {
        return {
          messages: [],
          targetFound: false,
          pagination: {
            totalCount,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        };
      }
      const beforeLimit = Math.floor((limit - 1) / 2);
      const beforeDesc =
        beforeLimit > 0
          ? (this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
                 WHERE created_at < ? OR (created_at = ? AND rowid < ?)
                 ORDER BY created_at DESC, rowid DESC LIMIT ?`,
              )
              .all(
                targetRow.created_at,
                targetRow.created_at,
                targetRow._rowid,
                beforeLimit + 1,
              ) as GlobalMsgRow[])
          : [];
      const hasMoreOlder = beforeDesc.length > beforeLimit;
      const beforeSlice = hasMoreOlder
        ? beforeDesc.slice(0, beforeLimit)
        : beforeDesc;
      const afterLimit = Math.max(0, limit - 1 - beforeSlice.length);
      const afterAsc =
        afterLimit > 0
          ? (this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
                 WHERE created_at > ? OR (created_at = ? AND rowid > ?)
                 ORDER BY created_at ASC, rowid ASC LIMIT ?`,
              )
              .all(
                targetRow.created_at,
                targetRow.created_at,
                targetRow._rowid,
                afterLimit + 1,
              ) as GlobalMsgRow[])
          : [];
      const hasMoreNewer = afterAsc.length > afterLimit;
      const afterSlice = hasMoreNewer
        ? afterAsc.slice(0, afterLimit)
        : afterAsc;
      beforeSlice.reverse();
      const windowRows = [...beforeSlice, targetRow, ...afterSlice];
      return {
        messages: this.filterGlobalMessagesByAccess(
          windowRows.map((r) => this.mapGlobalMessageRow(r)),
          allowedProjectIds,
        ),
        targetFound: true,
        pagination: {
          totalCount,
          hasMoreOlder,
          hasMoreNewer,
          oldestCursor:
            windowRows.length > 0 ? formatDispatchCursor(windowRows[0]!) : null,
          newestCursor:
            windowRows.length > 0
              ? formatDispatchCursor(windowRows[windowRows.length - 1]!)
              : null,
        },
      };
    }

    if (options.beforeCursor !== undefined) {
      const anchor = this.resolveGlobalMessageAnchor(options.beforeCursor);
      const descRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
           WHERE created_at < ? OR (created_at = ? AND rowid < ?)
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as GlobalMsgRow[];
      const hasMoreOlder = descRows.length > limit;
      const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
      pageRows.reverse();
      return {
        messages: this.filterGlobalMessagesByAccess(
          pageRows.map((r) => this.mapGlobalMessageRow(r)),
          allowedProjectIds,
        ),
        pagination: {
          totalCount,
          hasMoreOlder,
          hasMoreNewer: true,
          oldestCursor:
            pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
          newestCursor:
            pageRows.length > 0
              ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
              : null,
        },
      };
    }

    if (options.afterCursor !== undefined) {
      const anchor = this.resolveGlobalMessageAnchor(options.afterCursor);
      const ascRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
           WHERE created_at > ? OR (created_at = ? AND rowid > ?)
           ORDER BY created_at ASC, rowid ASC LIMIT ?`,
        )
        .all(anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as GlobalMsgRow[];
      const hasMoreNewer = ascRows.length > limit;
      const pageRows = hasMoreNewer ? ascRows.slice(0, limit) : ascRows;
      return {
        messages: this.filterGlobalMessagesByAccess(
          pageRows.map((r) => this.mapGlobalMessageRow(r)),
          allowedProjectIds,
        ),
        pagination: {
          totalCount,
          hasMoreOlder: true,
          hasMoreNewer,
          oldestCursor:
            pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
          newestCursor:
            pageRows.length > 0
              ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
              : null,
        },
      };
    }

    const descRows = this.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(limit + 1) as GlobalMsgRow[];
    const hasMoreOlder = descRows.length > limit;
    const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    pageRows.reverse();
    return {
      messages: this.filterGlobalMessagesByAccess(
        pageRows.map((r) => this.mapGlobalMessageRow(r)),
        allowedProjectIds,
      ),
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer: false,
        oldestCursor:
          pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor:
          pageRows.length > 0
            ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
            : null,
      },
    };
  }

  async saveGlobalDispatchImageAttachment(params: {
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    return this.schedulingOrchestrator.attachments.saveGlobalImageStream(params);
  }

  getGlobalDispatchAttachmentFile(attachmentId: string): {
    attachment: DispatchAttachment;
    absPath: string;
  } {
    return this.schedulingOrchestrator.attachments.getGlobalAttachmentFile(
      attachmentId,
    );
  }

  sendGlobalUserMessage(params: {
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    authorUserId?: string | null;
    canManageProjects?: boolean;
    allowedProjectIds: Set<string> | null;
  }): {
    userMessage: StudioGlobalDispatchMessage;
    thread: StudioGlobalDispatchThread;
  } {
    const res = this.schedulingOrchestrator.sendGlobalUserMessage(params);
    return {
      userMessage: res.userMessage as unknown as StudioGlobalDispatchMessage,
      thread: this.ensureGlobalThread(),
    };
  }

  async resolveGlobalDecision(
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
    allowedProjectIds: Set<string> | null = null,
    context?: {
      authorUserId?: string | null;
      canManageProjects?: boolean;
    },
  ): Promise<{
    message: StudioGlobalDispatchMessage;
    thread: StudioGlobalDispatchThread;
  }> {
    await this.schedulingOrchestrator.resolveGlobalDecision(
      messageId,
      choiceOrInput,
      customNote,
      allowedProjectIds,
      context,
    );
    const updated = this.db
      .prepare("SELECT * FROM studio_dispatch_messages WHERE id = ?")
      .get(messageId) as {
      id: string;
      role: DispatchMessageRole;
      kind: DispatchMessageKind;
      content_md: string;
      payload_json: string;
      target_project_ids_json: string;
      linked_project_id: string | null;
      linked_project_message_id: string | null;
      status: DispatchMessageStatus;
      decision_choice: string | null;
      created_at: number;
      resolved_at: number | null;
    };
    return {
      message: this.mapGlobalMessageRow(updated),
      thread: this.ensureGlobalThread(),
    };
  }

  private getUserMessageOutline(projectId: string): DispatchOutlineItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, content_md, payload_json, created_at
         FROM dispatch_messages
         WHERE project_id = ? AND role = 'user'
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(projectId) as Array<{
      id: string;
      content_md: string;
      payload_json: string;
      created_at: number;
    }>;

    return rows.map((row, index) => {
      const cleanedContent = row.content_md.trim();
      let previewSource = cleanedContent;
      if (!previewSource) {
        const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
        const attachments = Array.isArray(payload.attachments)
          ? (payload.attachments as Array<{ name?: string }>)
              .filter((a) => typeof a?.name === "string" && a.name.trim())
              .map((a) => ({ name: a.name!.trim() }))
          : [];
        previewSource =
          attachments.length > 0
            ? formatDispatchAttachmentSummary(attachments)
            : "(空消息)";
      }
      return {
        id: row.id,
        turnIndex: index + 1,
        preview: formatOutlinePreview(previewSource),
        createdAt: row.created_at,
      };
    });
  }

  private resolveDispatchMessageAnchor(
    projectId: string,
    cursor: string,
  ): { _rowid: number; created_at: number } {
    let anchor: { _rowid: number; created_at: number } | undefined;
    const cursorMatch = /^(-?\d+):(\d+)$/.exec(cursor);
    if (cursorMatch) {
      const parsedCreatedAt = Number(cursorMatch[1]);
      const parsedRowId = Number(cursorMatch[2]);
      if (Number.isSafeInteger(parsedCreatedAt) && Number.isSafeInteger(parsedRowId) && parsedRowId > 0) {
        anchor = this.db
          .prepare(
            `SELECT rowid AS _rowid, created_at
             FROM dispatch_messages
             WHERE project_id = ? AND created_at = ? AND rowid = ?
             LIMIT 1`,
          )
          .get(projectId, parsedCreatedAt, parsedRowId) as
          | { _rowid: number; created_at: number }
          | undefined;
      }
    } else {
      anchor = this.db
        .prepare(
          `SELECT rowid AS _rowid, created_at
           FROM dispatch_messages
           WHERE id = ? AND project_id = ?
           LIMIT 1`,
        )
        .get(cursor, projectId) as { _rowid: number; created_at: number } | undefined;
    }

    if (!anchor) {
      throw new ServiceError(`Invalid pagination cursor '${cursor}'`, 400, "INVALID_CURSOR");
    }
    return anchor;
  }

  private hydrateMessages(
    projectId: string,
    messages: DispatchMessage[],
    preloaded?: {
      jobs?: OrcaWorkerJob[];
      thread?: ProjectDispatchThread;
      settings?: StudioSettings;
    },
  ): DispatchMessage[] {
    // Batch-hydrate author & decision resolver display names without N+1 queries
    const memberIds = new Set<string>();
    const userIds = new Set<string>();
    for (const msg of messages) {
      if (msg.authorMemberId) memberIds.add(msg.authorMemberId);
      if (msg.resolvedByMemberId) memberIds.add(msg.resolvedByMemberId);
      if (msg.authorUserId) userIds.add(msg.authorUserId);
      if (msg.resolvedByUserId) userIds.add(msg.resolvedByUserId);
    }
    const memberSummaryMap = new Map<string, { displayName: string; kind: string }>();
    if (memberIds.size > 0) {
      const ids = Array.from(memberIds);
      const placeholders = ids.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`SELECT id, display_name, kind FROM members WHERE id IN (${placeholders})`)
        .all(...ids) as Array<{ id: string; display_name: string; kind: string }>;
      for (const r of rows) {
        memberSummaryMap.set(r.id, { displayName: r.display_name, kind: r.kind });
      }
    }
    const userDisplayMap = new Map<string, string>();
    if (userIds.size > 0) {
      const ids = Array.from(userIds);
      const placeholders = ids.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`SELECT id, display_name, username FROM users WHERE id IN (${placeholders})`)
        .all(...ids) as Array<{ id: string; display_name: string; username: string }>;
      for (const r of rows) {
        userDisplayMap.set(r.id, r.display_name?.trim() || r.username);
      }
    }
    const withAuthors = messages.map((msg) => {
      const authorMember = msg.authorMemberId ? memberSummaryMap.get(msg.authorMemberId) : undefined;
      const resolverMember = msg.resolvedByMemberId
        ? memberSummaryMap.get(msg.resolvedByMemberId)
        : undefined;
      const authorDisplayName =
        authorMember?.displayName ??
        (msg.authorUserId ? userDisplayMap.get(msg.authorUserId) : undefined) ??
        null;
      const resolvedByDisplayName =
        resolverMember?.displayName ??
        (msg.resolvedByUserId ? userDisplayMap.get(msg.resolvedByUserId) : undefined) ??
        null;
      if (!authorDisplayName && !resolvedByDisplayName && !authorMember) {
        return msg;
      }
      return {
        ...msg,
        authorDisplayName,
        authorKind: authorMember?.kind ?? (msg.authorUserId ? "human" : null),
        resolvedByDisplayName,
      };
    });

    if (!withAuthors.some((m) => m.kind === "progress_capsule")) {
      return withAuthors;
    }
    const thread = preloaded?.thread ?? this.ensureThread(projectId);
    const settings = preloaded?.settings ?? this.getSettings();
    const coordRuntime = resolveCoordinatorRuntime(thread, settings);
    const jobs =
      preloaded?.jobs ??
      (
        this.db
          .prepare("SELECT * FROM orca_worker_jobs WHERE project_id = ? ORDER BY created_at ASC")
          .all(projectId) as WorkerJobRow[]
      ).map(mapJobRow);
    const jobById = new Map(jobs.map((j) => [j.id, j]));

    return withAuthors.map((msg) => {
      if (msg.kind !== "progress_capsule") return msg;
      const payload = { ...msg.payload };
      payload.dispatcherAgent =
        typeof payload.dispatcherAgent === "string" && payload.dispatcherAgent.trim()
          ? payload.dispatcherAgent.trim()
          : coordRuntime.agentId;
      payload.dispatcherModel =
        typeof payload.dispatcherModel === "string" && payload.dispatcherModel.trim()
          ? payload.dispatcherModel.trim()
          : coordRuntime.modelId ?? null;
      payload.dispatcherModelLabel =
        typeof payload.dispatcherModelLabel === "string" && payload.dispatcherModelLabel.trim()
          ? payload.dispatcherModelLabel.trim()
          : (typeof payload.dispatcherModel === "string" ? payload.dispatcherModel : "") ||
            coordRuntime.effectiveModelLabel;

      const batchJobs = jobs.filter((j) => j.dispatchMessageId === msg.id);
      const rawPayloadJobs = Array.isArray(payload.jobs)
        ? (payload.jobs as Array<Record<string, unknown>>)
        : [];
      if (rawPayloadJobs.length > 0) {
        payload.jobs = rawPayloadJobs.map((pj) => {
          const jobId = typeof pj.id === "string" ? pj.id : "";
          const live = jobId ? jobById.get(jobId) : undefined;
          if (!live) {
            return {
              ...pj,
              agentId:
                typeof pj.agentId === "string" && pj.agentId
                  ? pj.agentId
                  : settings.workerAgent || "antigravity",
              effectiveModelLabel:
                typeof pj.effectiveModelLabel === "string" && pj.effectiveModelLabel
                  ? pj.effectiveModelLabel
                  : typeof pj.modelId === "string" && pj.modelId
                    ? pj.modelId
                    : "默认模型",
            };
          }
          return {
            ...pj,
            status: live.status,
            attemptNo: live.attemptNo,
            agentId: live.agentId,
            modelId: live.modelId,
            effectiveModelLabel: live.effectiveModelLabel ?? "默认模型",
            modelTier: live.modelTier ?? "t2",
            modelSource: live.modelSource ?? "executor_default",
            worktreeMode: live.worktreeMode,
            dependsOnJobIds: live.dependsOnJobIds,
          };
        });
      } else if (batchJobs.length > 0) {
        payload.jobs = batchJobs.map((live) => ({
          id: live.id,
          taskTitle: live.taskTitle,
          roleLabel: live.roleLabel,
          status: live.status,
          attemptNo: live.attemptNo,
          agentId: live.agentId,
          modelId: live.modelId,
          effectiveModelLabel: live.effectiveModelLabel ?? "默认模型",
          modelTier: live.modelTier ?? "t2",
          modelSource: live.modelSource ?? "executor_default",
          worktreeMode: live.worktreeMode,
          dependsOnJobIds: live.dependsOnJobIds,
        }));
      }
      return { ...msg, payload };
    });
  }

  getThreadState(
    projectId: string,
    options?: { messageLimit?: number },
  ): ProjectDispatchState {
    reconcileStaleDecisionCards(this.db, projectId);
    this.schedulingOrchestrator.scheduleProjectExternalMergeReconcile(projectId);
    const thread = this.ensureThread(projectId);
    const totalCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM dispatch_messages WHERE project_id = ?")
        .get(projectId) as { count: number }
    ).count;

    let messageRows: DispatchMessageRowWithRowId[];
    let hasMoreOlder = false;
    if (options?.messageLimit !== undefined) {
      const limit = options.messageLimit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new ServiceError("messageLimit must be an integer between 1 and 200", 400, "INVALID_LIMIT");
      }
      const descRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, *
           FROM dispatch_messages
           WHERE project_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(projectId, limit + 1) as DispatchMessageRowWithRowId[];
      hasMoreOlder = descRows.length > limit;
      messageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
      messageRows.reverse();
    } else {
      messageRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, *
           FROM dispatch_messages
           WHERE project_id = ?
           ORDER BY created_at ASC, rowid ASC`,
        )
        .all(projectId) as DispatchMessageRowWithRowId[];
    }

    const messages = messageRows.map(mapMessageRow);
    const messagePagination: DispatchMessagePagination = {
      totalCount,
      hasMoreOlder,
      hasMoreNewer: false,
      oldestCursor: messageRows.length > 0 ? formatDispatchCursor(messageRows[0]!) : null,
      newestCursor:
        messageRows.length > 0 ? formatDispatchCursor(messageRows[messageRows.length - 1]!) : null,
    };
    const userMessageOutline = this.getUserMessageOutline(projectId);

    const jobs = (
      this.db
        .prepare(
          "SELECT * FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL ORDER BY created_at ASC",
        )
        .all(projectId) as WorkerJobRow[]
    ).map(mapJobRow);

    const archivedJobsCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NOT NULL",
        )
        .get(projectId) as { count: number }
    ).count;

    const archivedDagTasksCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM tasks WHERE project_id = ? AND archived_at IS NOT NULL",
        )
        .get(projectId) as { count: number }
    ).count;

    const skills = this.skillService.listSkillsForProject(projectId);
    const project = this.projectService.getProjectById(projectId);
    const settings = this.getSettings();
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const linked = new Map<
      string,
      { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
    >();
    const listing = scanProjectKnowledge(projectId, workspaceRoot, jobs, {
      outLinked: linked,
    });
    const preloadedTickets = this.schedulingOrchestrator.engine.listTickets(projectId);
    const ticketById = new Map(preloadedTickets.map((t) => [t.id, t]));
    const enrichedJobs: OrcaWorkerJob[] = jobs.map((job) => {
      const refs = linked.get(job.id);
      const workerSessions = this.schedulingOrchestrator.getWorkerSessionSummaries(
        job.id,
      );
      const activeWorkersCount = workerSessions.filter((w) => w.isActive).length;
      const liveActivity = this.schedulingOrchestrator.getWorkerLiveActivity(
        job.id,
      );
      return this.enrichJobWithTicketFidelity(
        {
          ...job,
          ...(refs
            ? { deliverables: refs.deliverables, referencedDocs: refs.referencedDocs }
            : {}),
          liveActivity,
          activeWorkersCount,
          workerSessions,
        },
        ticketById.get(job.id) ?? null,
      );
    });

    const latestCompaction = getLatestCompaction(this.db, projectId);
    const compactionsCount = Math.min(
      20,
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS count FROM dispatch_compactions WHERE project_id = ?",
          )
          .get(projectId) as { count: number }
      ).count,
    );
    const pendingEvolutionsCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM evolution_proposals WHERE project_id = ? AND status = 'draft'",
        )
        .get(projectId) as { count: number }
    ).count;
    const metrics = getProjectMetrics(this.db, projectId, settings.dailyBudgetUsd);

    let screenshots: Array<{ name: string; url: string }> | undefined;
    try {
      const starterDir =
        typeof project?.settings?.starterWebDir === "string"
          ? project.settings.starterWebDir.trim()
          : "";
      if (starterDir) {
        const shotsDir = path.join(starterDir, "docs", "screenshots");
        if (fs.existsSync(shotsDir) && fs.statSync(shotsDir).isDirectory()) {
          const files = fs
            .readdirSync(shotsDir)
            .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
            .sort()
            .slice(0, 20);
          if (files.length > 0) {
            screenshots = files.map((fileName) => ({
              name: fileName,
              url: `/sandbox/projects/${encodeURIComponent(projectId)}/preview/docs/screenshots/${encodeURIComponent(fileName)}`,
            }));
          }
        }
      }
    } catch {}

    const enrichedThread = this.enrichProjectThread(thread, settings);
    const hydratedMessages = this.hydrateMessages(projectId, messages, {
      jobs: enrichedJobs,
      thread: enrichedThread,
      settings,
    });
    const pendingDecisionIds = (
      this.db
        .prepare(
          `SELECT id FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
           ORDER BY created_at DESC`,
        )
        .all(projectId) as Array<{ id: string }>
    ).map((r) => r.id);

    return {
      thread: enrichedThread,
      messages: hydratedMessages,
      jobs: enrichedJobs,
      archivedJobsCount,
      archivedDagTasksCount,
      skills,
      knowledgeCount: listing.items.length,
      compactionsCount,
      latestCompaction,
      pendingEvolutionsCount,
      metrics,
      messagePagination,
      userMessageOutline,
      pendingDecisionIds,
      ...(screenshots ? { screenshots } : {}),
    };
  }

  listDispatchMessages(
    projectId: string,
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ): DispatchMessagesPage {
    reconcileStaleDecisionCards(this.db, projectId);
    this.ensureThread(projectId);
    const limit = options.limit ?? 30;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new ServiceError("limit must be an integer between 1 and 100", 400, "INVALID_LIMIT");
    }

    const activeModes = [options.beforeCursor, options.afterCursor, options.aroundMessageId].filter(
      (v) => v !== undefined,
    );
    if (activeModes.length > 1) {
      throw new ServiceError(
        "beforeCursor, afterCursor, and aroundMessageId are mutually exclusive",
        400,
        "INVALID_QUERY",
      );
    }

    const totalCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM dispatch_messages WHERE project_id = ?")
        .get(projectId) as { count: number }
    ).count;

    if (options.aroundMessageId !== undefined) {
      const targetRow = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM dispatch_messages WHERE id = ? AND project_id = ? LIMIT 1`,
        )
        .get(options.aroundMessageId, projectId) as DispatchMessageRowWithRowId | undefined;

      if (!targetRow) {
        return {
          messages: [],
          targetFound: false,
          pagination: {
            totalCount,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        };
      }

      const beforeLimit = Math.floor((limit - 1) / 2);
      let beforeDesc =
        beforeLimit > 0
          ? (this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM dispatch_messages
                 WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
                 ORDER BY created_at DESC, rowid DESC LIMIT ?`,
              )
              .all(projectId, targetRow.created_at, targetRow.created_at, targetRow._rowid, beforeLimit + 1) as DispatchMessageRowWithRowId[])
          : [];
      let hasMoreOlder = beforeDesc.length > beforeLimit;
      let beforeSlice = hasMoreOlder ? beforeDesc.slice(0, beforeLimit) : beforeDesc;

      const afterLimit = Math.max(0, limit - 1 - beforeSlice.length);
      const afterAsc =
        afterLimit > 0
          ? (this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM dispatch_messages
                 WHERE project_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
                 ORDER BY created_at ASC, rowid ASC LIMIT ?`,
              )
              .all(projectId, targetRow.created_at, targetRow.created_at, targetRow._rowid, afterLimit + 1) as DispatchMessageRowWithRowId[])
          : [];
      const hasMoreNewer = afterAsc.length > afterLimit;
      const afterSlice = hasMoreNewer ? afterAsc.slice(0, afterLimit) : afterAsc;

      if (!hasMoreNewer && hasMoreOlder && beforeSlice.length + 1 + afterSlice.length < limit) {
        const toppedBeforeLimit = Math.max(0, limit - 1 - afterSlice.length);
        beforeDesc = this.db
          .prepare(
            `SELECT rowid AS _rowid, * FROM dispatch_messages
             WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
             ORDER BY created_at DESC, rowid DESC LIMIT ?`,
          )
          .all(projectId, targetRow.created_at, targetRow.created_at, targetRow._rowid, toppedBeforeLimit + 1) as DispatchMessageRowWithRowId[];
        hasMoreOlder = beforeDesc.length > toppedBeforeLimit;
        beforeSlice = hasMoreOlder ? beforeDesc.slice(0, toppedBeforeLimit) : beforeDesc;
      }

      beforeSlice.reverse();
      const windowRows = [...beforeSlice, targetRow, ...afterSlice];
      return {
        messages: this.hydrateMessages(projectId, windowRows.map(mapMessageRow)),
        targetFound: true,
        pagination: {
          totalCount,
          hasMoreOlder,
          hasMoreNewer,
          oldestCursor: windowRows.length > 0 ? formatDispatchCursor(windowRows[0]!) : null,
          newestCursor: windowRows.length > 0 ? formatDispatchCursor(windowRows[windowRows.length - 1]!) : null,
        },
      };
    }

    if (options.beforeCursor !== undefined) {
      const anchor = this.resolveDispatchMessageAnchor(projectId, options.beforeCursor);
      const descRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM dispatch_messages
           WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(projectId, anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as DispatchMessageRowWithRowId[];
      const hasMoreOlder = descRows.length > limit;
      const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
      pageRows.reverse();
      return {
        messages: this.hydrateMessages(projectId, pageRows.map(mapMessageRow)),
        pagination: {
          totalCount,
          hasMoreOlder,
          hasMoreNewer: true,
          oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
          newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
        },
      };
    }

    if (options.afterCursor !== undefined) {
      const anchor = this.resolveDispatchMessageAnchor(projectId, options.afterCursor);
      const ascRows = this.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM dispatch_messages
           WHERE project_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
           ORDER BY created_at ASC, rowid ASC LIMIT ?`,
        )
        .all(projectId, anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as DispatchMessageRowWithRowId[];
      const hasMoreNewer = ascRows.length > limit;
      const pageRows = hasMoreNewer ? ascRows.slice(0, limit) : ascRows;
      return {
        messages: this.hydrateMessages(projectId, pageRows.map(mapMessageRow)),
        pagination: {
          totalCount,
          hasMoreOlder: true,
          hasMoreNewer,
          oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
          newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
        },
      };
    }

    const descRows = this.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM dispatch_messages WHERE project_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(projectId, limit + 1) as DispatchMessageRowWithRowId[];
    const hasMoreOlder = descRows.length > limit;
    const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    pageRows.reverse();
    return {
      messages: this.hydrateMessages(projectId, pageRows.map(mapMessageRow)),
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer: false,
        oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
      },
    };
  }

  async getProjectExecutionTrace(
    projectId: string,
    options: {
      capsuleMessageId?: string;
      scope?: "latest" | "all";
    } = {},
  ): Promise<ProjectExecutionTrace> {
    const state = this.getThreadState(projectId);
    const settings = this.getSettings();
    return buildProjectExecutionTrace({
      db: this.db,
      projectId,
      thread: state.thread,
      settings,
      messages: state.messages,
      jobs: state.jobs,
      inboxMessages: [],
      capsuleMessageId: options.capsuleMessageId,
      scope: options.scope,
    });
  }

  getProjectKnowledge(
    projectId: string,
    options?: ScanKnowledgeOptions,
  ): ProjectKnowledgeListing {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const jobs = (
      this.db
        .prepare("SELECT * FROM orca_worker_jobs WHERE project_id = ? ORDER BY created_at ASC")
        .all(projectId) as WorkerJobRow[]
    ).map(mapJobRow);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return scanProjectKnowledge(projectId, workspaceRoot, jobs, options);
  }

  getProjectKnowledgeFile(
    projectId: string,
    relPath: string,
  ): { item: ProjectKnowledgeItem; content: string } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    if (/^docs\/_ledger\//i.test(relPath.replace(/\\/g, "/"))) {
      ensureProjectLedgers(workspaceRoot, project.name, project.engineType);
      refreshProjectStateDigest(
        this.db,
        projectId,
        workspaceRoot,
        project.name,
        project.engineType,
      );
    }
    return readKnowledgeTextFile(projectId, workspaceRoot, relPath);
  }

  getProjectKnowledgeRawFile(
    projectId: string,
    relPath: string,
  ): {
    absPath: string;
    mimeType: string;
    sizeBytes: number;
    fileName: string;
    isDownloadAttachment: boolean;
  } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return resolveKnowledgeRawFile(workspaceRoot, relPath);
  }

  saveProjectKnowledgeFile(
    projectId: string,
    input: {
      category: KnowledgeCategory;
      fileName: string;
      content: string;
      docType?: KnowledgeDocType;
    },
  ): { item: ProjectKnowledgeItem; content: string } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return writeKnowledgeTextFile(projectId, workspaceRoot, input);
  }

  updateKnowledgeDocStatus(
    projectId: string,
    relPath: string,
    status: KnowledgeDocStatus,
    supersededBy?: string,
  ): { item: ProjectKnowledgeItem; content: string } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const updated = updateKnowledgeDocStatus(
      projectId,
      workspaceRoot,
      relPath,
      status,
      supersededBy,
    );
    refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
    this.broadcastUpdate(projectId);
    return updated;
  }

  updateKnowledgeDocAdmission(
    projectId: string,
    relPath: string,
    admitted: boolean,
    docType?: KnowledgeDocType,
  ): { item: ProjectKnowledgeItem; content: string } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const updated = updateKnowledgeDocAdmission(
      projectId,
      workspaceRoot,
      relPath,
      admitted,
      docType,
    );
    refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
    this.broadcastUpdate(projectId);
    return updated;
  }

  listProjectTaskReports(
    projectId: string,
    query?: ListTaskReportsQuery,
  ): ProjectTaskReportsResponse {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return this.taskReportService.listProjectTaskReports(
      projectId,
      workspaceRoot,
      query,
    );
  }

  getProjectTaskReport(
    projectId: string,
    taskId: string,
  ): { report: TaskReportRecord } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return {
      report: this.taskReportService.getTaskReport(
        projectId,
        taskId,
        workspaceRoot,
      ),
    };
  }

  upsertProjectTaskReport(
    projectId: string,
    taskId: string,
    input: UpsertTaskReportInput,
  ): { report: TaskReportRecord } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const { title, ...payload } = input;
    const report = this.taskReportService.upsertTaskReport({
      projectId,
      taskId,
      payload,
      source: "manual",
      title,
      workspaceRoot,
    });
    this.broadcastUpdate(projectId);
    return { report };
  }

  listReportAnnotations(
    projectId: string,
    query?: ListReportAnnotationsQuery,
  ): ReportAnnotationsResponse {
    this.projectService.requireProjectById(projectId);
    return this.reportAnnotationService.listAnnotations(projectId, query);
  }

  getProjectReportAnnotationCounts(
    projectId: string,
  ): ReportAnnotationCountsResponse {
    this.projectService.requireProjectById(projectId);
    return {
      counts: this.reportAnnotationService.getProjectAnnotationCounts(projectId),
    };
  }

  createReportAnnotation(
    projectId: string,
    input: CreateReportAnnotationInput,
    authorName?: string,
  ): { annotation: ReportAnnotation } {
    this.projectService.requireProjectById(projectId);
    const annotation = this.reportAnnotationService.createAnnotation(
      projectId,
      input,
      authorName,
    );
    if (annotation.targetKind === "explore_plan") {
      const plan = this.schedulingOrchestrator.harness.getPlan(annotation.targetKey);
      if (plan && plan.projectId === projectId) {
        this.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
      }
    }
    this.broadcastUpdate(projectId);
    return { annotation };
  }

  updateReportAnnotation(
    projectId: string,
    annotationId: string,
    patch: UpdateReportAnnotationInput,
  ): { annotation: ReportAnnotation } {
    this.projectService.requireProjectById(projectId);
    const annotation = this.reportAnnotationService.updateAnnotation(
      projectId,
      annotationId,
      patch,
    );
    if (annotation.targetKind === "explore_plan") {
      const plan = this.schedulingOrchestrator.harness.getPlan(annotation.targetKey);
      if (plan && plan.projectId === projectId) {
        this.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
      }
    }
    this.broadcastUpdate(projectId);
    return { annotation };
  }

  deleteReportAnnotation(projectId: string, annotationId: string): { ok: true } {
    this.projectService.requireProjectById(projectId);
    const row = this.db
      .prepare(
        "SELECT target_kind, target_key FROM report_annotations WHERE id = ? AND project_id = ?",
      )
      .get(annotationId, projectId) as
      | { target_kind: string; target_key: string }
      | undefined;
    this.reportAnnotationService.deleteAnnotation(projectId, annotationId);
    if (row?.target_kind === "explore_plan") {
      const plan = this.schedulingOrchestrator.harness.getPlan(row.target_key);
      if (plan && plan.projectId === projectId) {
        this.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
      }
    }
    this.broadcastUpdate(projectId);
    return { ok: true };
  }

  convertReportAnnotationsToTasks(
    projectId: string,
    input: ConvertReportAnnotationsInput,
  ): ConvertReportAnnotationsResponse {
    this.projectService.requireProjectById(projectId);
    const resolved = this.reportAnnotationService.resolveAnnotationsForConversion(
      projectId,
      input,
    );
    const conversionId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const splitStrategy = input.splitStrategy ?? "auto";
    const producerNote = input.producerNote?.trim() ?? "";

    const compiledPromptMd = compileReportAnnotationsForCoordinator({
      targetKind: input.targetKind,
      targetKey: resolved.normalizedKey,
      targetTitle: resolved.targetTitle,
      sourceTaskId: resolved.sourceTaskId,
      splitStrategy,
      producerNote,
      annotations: resolved.annotations.map((a) => ({
        id: a.id,
        kind: a.kind,
        commentMd: a.commentMd,
        anchor: a.anchor,
      })),
    });

    const conversionPayload: ReportReviewConversionPayload = {
      conversionId,
      targetKind: input.targetKind,
      targetKey: resolved.normalizedKey,
      targetTitle: resolved.targetTitle,
      sourceTaskId: resolved.sourceTaskId,
      splitStrategy,
      annotationIds: resolved.annotations.map((a) => a.id),
      annotationCount: resolved.annotations.length,
      ...(producerNote ? { producerNote } : {}),
    };

    const sent = this.schedulingOrchestrator.sendUserMessage(
      projectId,
      compiledPromptMd,
      [],
      {
        forceCoordinator: true,
        extraPayload: { reportReviewConversion: conversionPayload },
      },
    );

    const recorded = this.reportAnnotationService.recordConversion({
      conversionId,
      projectId,
      targetKind: input.targetKind,
      targetKey: resolved.normalizedKey,
      targetTitle: resolved.targetTitle,
      dispatchMessageId: sent.userMessage.id,
      annotationIds: resolved.annotations.map((a) => a.id),
      splitStrategy,
      producerNote,
      compiledPromptMd,
    });

    this.broadcastUpdate(projectId);
    return {
      conversion: recorded.conversion,
      updatedAnnotations: recorded.updatedAnnotations,
      dispatchMessageId: sent.userMessage.id,
      receipt: sent.receipt,
    };
  }

  private resolveTaskDiffInputs(
    projectId: string,
    taskId: string,
  ): { workspaceRoot: string | null; reportChangedFiles: string[] } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    let reportChangedFiles: string[] = [];
    try {
      const report = this.taskReportService.getTaskReport(
        projectId,
        taskId,
        workspaceRoot,
      );
      reportChangedFiles = report.implementation.changedFiles;
    } catch (err) {
      const ticketExists = this.db
        .prepare("SELECT 1 FROM scheduling_tickets WHERE id = ? AND project_id = ?")
        .get(taskId, projectId);
      if (!ticketExists) {
        throw err;
      }
    }
    return { workspaceRoot, reportChangedFiles };
  }

  getProjectTaskReportDiffFiles(
    projectId: string,
    taskId: string,
  ): TaskReportDiffFilesResponse {
    const { workspaceRoot, reportChangedFiles } = this.resolveTaskDiffInputs(
      projectId,
      taskId,
    );
    return this.taskReportDiffService.listDiffFiles({
      projectId,
      taskId,
      workspaceRoot,
      reportChangedFiles,
    });
  }

  getProjectTaskReportFileDiff(
    projectId: string,
    taskId: string,
    query: GetTaskReportFileDiffQuery,
  ): TaskReportFileDiffResponse {
    const { workspaceRoot, reportChangedFiles } = this.resolveTaskDiffInputs(
      projectId,
      taskId,
    );
    return this.taskReportDiffService.getFileDiff({
      projectId,
      taskId,
      workspaceRoot,
      reportChangedFiles,
      query,
    });
  }

  getProjectTaskReportDiffRaw(
    projectId: string,
    taskId: string,
    query: GetTaskReportDiffRawQuery,
  ): { buffer: Buffer; mimeType: string; sizeBytes: number } {
    const { workspaceRoot } = this.resolveTaskDiffInputs(projectId, taskId);
    const blob = this.taskReportDiffService.getDiffRawBlob({
      projectId,
      taskId,
      workspaceRoot,
      query,
    });
    if (!blob) {
      throw new ServiceError(
        `未找到任务 ${taskId} 关联的图片资源`,
        404,
        "TASK_REPORT_DIFF_RAW_NOT_FOUND",
      );
    }
    return blob;
  }

  getProjectLedgers(projectId: string): ProjectLedgersPayload {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return getProjectLedgersPayload(
      this.db,
      projectId,
      workspaceRoot,
      project.name,
      project.engineType,
    );
  }

  refreshProjectLedgers(projectId: string): ProjectLedgersPayload {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    ensureProjectLedgers(workspaceRoot, project.name, project.engineType);
    refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
    refreshProjectStateDigest(
      this.db,
      projectId,
      workspaceRoot,
      project.name,
      project.engineType,
    );
    this.broadcastUpdate(projectId);
    return this.getProjectLedgers(projectId);
  }

  getProjectStandardizationAudit(projectId: string): {
    audit: ProjectStructureAudit;
  } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return {
      audit: auditProjectStructure(workspaceRoot, {
        engineType: project.engineType,
      }),
    };
  }

  applyProjectStandardization(
    projectId: string,
    input: Partial<ApplyProjectStandardizationBody>,
  ): { result: StandardizationApplyResult } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const result = applyWorkspaceStandardization(workspaceRoot, {
      ...input,
      projectName: project.name,
      engineType: project.engineType,
    });
    this.broadcastUpdate(projectId);
    return { result };
  }

  rollbackProjectStandardization(
    projectId: string,
    runId: string,
  ): { result: StandardizationRollbackResult } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const result = rollbackWorkspaceStandardization(workspaceRoot, runId);
    refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
    this.broadcastUpdate(projectId);
    return { result };
  }

  compactProjectHistory(
    projectId: string,
  ): { compaction: DispatchCompactionRecord | null; thread: ProjectDispatchThread } {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    const compaction = compactDispatchHistory(this.db, projectId, workspaceRoot, {
      projectName: project.name,
      engineType: project.engineType,
      keepRecentCount: 6,
      minMessagesToCompact: 2,
    });
    this.broadcastUpdate(projectId);
    return { compaction, thread: this.ensureThread(projectId) };
  }

  getProjectMetrics(projectId: string): ProjectMetricsPayload {
    this.projectService.requireProjectById(projectId);
    const settings = this.getSettings();
    return getProjectMetrics(this.db, projectId, settings.dailyBudgetUsd);
  }

  async saveDispatchImageAttachment(params: {
    projectId: string;
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    this.projectService.requireProjectById(params.projectId);
    return this.schedulingOrchestrator.attachments.saveImageStream(params);
  }

  getDispatchAttachmentFile(
    projectId: string,
    attachmentId: string,
  ): { attachment: DispatchAttachment; absPath: string } {
    this.projectService.requireProjectById(projectId);
    return this.schedulingOrchestrator.attachments.getAttachmentFile(
      projectId,
      attachmentId,
    );
  }

  sendUserMessage(
    projectId: string,
    text: string,
    attachmentIds: string[] = [],
    options?: {
      mode?: ChatInteractionMode;
      quotes?: ChatQuote[];
      author?: OrgMessageAuthor;
    },
  ): {
    userMessage: DispatchMessage;
    thread: ProjectDispatchThread;
    receipt: {
      messageId: string;
      routeTarget: "fast_command" | "explore" | "coordinator";
      lane: IntentLane;
      reason: string;
    };
  } {
    const cleanText = text.trim();
    if (
      !hasSendableChatQuoteContent(cleanText, options?.quotes) &&
      attachmentIds.length === 0
    ) {
      throw new ServiceError(
        "请输入消息内容或至少附带一张图片",
        400,
        "VALIDATION_ERROR",
      );
    }
    const res = this.schedulingOrchestrator.sendUserMessage(
      projectId,
      cleanText,
      attachmentIds,
      options,
    );
    return {
      userMessage: res.userMessage as unknown as DispatchMessage,
      thread: this.ensureThread(projectId),
      receipt: res.receipt,
    };
  }

  getProjectHarnessState(projectId: string) {
    return this.schedulingOrchestrator.getHarnessState(projectId);
  }

  getExplorePlanDetail(projectId: string, planId: string) {
    return this.schedulingOrchestrator.getExplorePlanDetail(projectId, planId);
  }

  reviseExplorePlan(
    projectId: string,
    planId: string,
    input: {
      annotationIds?: string[];
      questionAnswers?: Array<{ questionId: string; answer: string }>;
      producerNote?: string;
    },
  ) {
    return this.schedulingOrchestrator.reviseExplorePlan(projectId, planId, input);
  }

  updateExplorePlan(
    projectId: string,
    planId: string,
    patch: {
      title?: string;
      summary?: string;
      proposalMd?: string;
      openQuestions?: ExploreOpenQuestion[];
      goals?: string[];
      nonGoals?: string[];
      lockedDecisions?: string[];
      defaultAssumptions?: string[];
      acceptanceCriteria?: string[];
      tasks?: ExploreTodoTask[];
      status?: ExplorePlanStatus;
    },
  ): ExplorePlan {
    this.projectService.requireProjectById(projectId);
    const existing = this.schedulingOrchestrator.harness.getPlan(planId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const updated = this.schedulingOrchestrator.harness.updatePlanByUser(planId, patch);
    this.schedulingOrchestrator.syncCreativeReportAnchor(projectId, updated);
    this.broadcastUpdate(projectId);
    return updated;
  }

  saveExplorePlan(
    projectId: string,
    planId: string,
    options?: { promoteToWiki?: boolean },
  ): { plan: ExplorePlan; artifactPath: string | null } {
    return this.schedulingOrchestrator.saveExplorePlan(projectId, planId, options);
  }

  expandExplorePlan(
    projectId: string,
    planId: string,
    options?: { selectedTaskKeys?: string[] },
  ) {
    return this.schedulingOrchestrator.expandExplorePlan(projectId, planId, options);
  }

  skipExplorePlanToDispatch(projectId: string, planId: string) {
    return this.schedulingOrchestrator.skipExplorePlanToDispatch(projectId, planId);
  }

  getProjectHooks(projectId: string): ProjectHooksConfig {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    return this.schedulingOrchestrator.harness.readProjectHooks(workspaceRoot);
  }

  saveProjectHooks(
    projectId: string,
    config: ProjectHooksConfig,
  ): ProjectHooksConfig {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    if (!workspaceRoot) {
      throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
    }
    const saved = this.schedulingOrchestrator.harness.saveProjectHooks(workspaceRoot, config);
    this.broadcastUpdate(projectId);
    return saved;
  }

  upsertProjectHookRule(
    projectId: string,
    rule: ProjectHookRule,
  ): ProjectHooksConfig {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    if (!workspaceRoot) {
      throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
    }
    const saved = this.schedulingOrchestrator.harness.upsertProjectHookRule(workspaceRoot, rule);
    this.broadcastUpdate(projectId);
    return saved;
  }

  deleteProjectHookRule(projectId: string, ruleId: string): ProjectHooksConfig {
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
    if (!workspaceRoot) {
      throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
    }
    const saved = this.schedulingOrchestrator.harness.deleteProjectHookRule(workspaceRoot, ruleId);
    this.broadcastUpdate(projectId);
    return saved;
  }

  private resolveTasteWorkspaceRoot(
    scope: TasteProfileScope,
    projectId?: string,
  ): string | null {
    if (scope === "studio") return null;
    if (!projectId) {
      throw new ServiceError("缺少 projectId", 400, "VALIDATION_ERROR");
    }
    const project = this.projectService.requireProjectById(projectId);
    const thread = this.ensureThread(projectId);
    return resolveProjectWorkspaceRoot(project, thread);
  }

  getTasteProfile(scope: TasteProfileScope, projectId?: string): TasteProfile {
    const workspaceRoot = this.resolveTasteWorkspaceRoot(scope, projectId);
    return this.schedulingOrchestrator.harness.getTasteProfile(scope, workspaceRoot);
  }

  addTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    input: {
      category?: TasteProfileCategory;
      rule: string;
      rationale?: string;
      sourceTicketId?: string;
    },
  ): TasteProfile {
    const workspaceRoot = this.resolveTasteWorkspaceRoot(scope, projectId);
    const next = this.schedulingOrchestrator.harness.addTasteItem(
      scope,
      workspaceRoot,
      input,
    );
    if (projectId) this.broadcastUpdate(projectId);
    return next;
  }

  updateTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    itemId: string,
    patch: {
      category?: TasteProfileCategory;
      rule?: string;
      rationale?: string;
      enabled?: boolean;
    },
  ): TasteProfile {
    const workspaceRoot = this.resolveTasteWorkspaceRoot(scope, projectId);
    const next = this.schedulingOrchestrator.harness.updateTasteItem(
      scope,
      workspaceRoot,
      itemId,
      patch,
    );
    if (projectId) this.broadcastUpdate(projectId);
    return next;
  }

  deleteTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    itemId: string,
  ): TasteProfile {
    const workspaceRoot = this.resolveTasteWorkspaceRoot(scope, projectId);
    const next = this.schedulingOrchestrator.harness.deleteTasteItem(
      scope,
      workspaceRoot,
      itemId,
    );
    if (projectId) this.broadcastUpdate(projectId);
    return next;
  }

  async resolveDecision(
    projectId: string,
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
    actor?: OrgDecisionActor,
  ): Promise<{ message: DispatchMessage; thread: ProjectDispatchThread }> {
    const exists = this.db
      .prepare("SELECT id FROM dispatch_messages WHERE id = ? AND project_id = ?")
      .get(messageId, projectId);
    if (!exists) {
      throw new ServiceError(`Decision message '${messageId}' not found`, 404, "DECISION_NOT_FOUND");
    }
    await this.schedulingOrchestrator.resolveDecision(
      projectId,
      messageId,
      choiceOrInput,
      customNote,
      actor,
    );
    const updatedMsg = this.db
      .prepare("SELECT * FROM dispatch_messages WHERE id = ?")
      .get(messageId) as DispatchMessageRow;
    const [hydrated] = this.hydrateMessages(projectId, [mapMessageRow(updatedMsg)]);
    return {
      message: hydrated ?? mapMessageRow(updatedMsg),
      thread: this.ensureThread(projectId),
    };
  }

  async recoverInterruptedThread(
    projectId: string,
  ): Promise<{ recovered: boolean; thread: ProjectDispatchThread }> {
    this.ensureThread(projectId);
    const rec = this.schedulingOrchestrator.engine.reconcileInterrupted({ projectId });
    this.broadcastUpdate(projectId);
    return {
      recovered: rec.recoveredTickets > 0,
      thread: this.ensureThread(projectId),
    };
  }

  async retryWorkerJob(
    projectId: string,
    jobId: string,
  ): Promise<OrcaWorkerJob> {
    const ticket = this.schedulingOrchestrator.engine.getTicket(jobId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    await this.schedulingOrchestrator.retryTicket(projectId, jobId);
    const row = this.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
      .get(jobId, projectId) as WorkerJobRow | undefined;
    if (!row) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    return mapJobRow(row);
  }

  async sendWorkerMessage(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<{
    accepted: true;
    job: OrcaWorkerJob;
    entry: WorkerStreamEntry;
    deliveryStatus: WorkerStreamEntry["deliveryStatus"];
  }> {
    const ticket = this.schedulingOrchestrator.engine.getTicket(jobId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    const sent = await this.schedulingOrchestrator.sendWorkerDirectMessage(
      projectId,
      jobId,
      message,
      interrupt,
      quotes,
      attachmentIds,
    );
    const row = this.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
      .get(jobId, projectId) as WorkerJobRow | undefined;
    if (!row) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    const workerSessions = this.schedulingOrchestrator.getWorkerSessionSummaries(jobId);
    const job: OrcaWorkerJob = {
      ...mapJobRow(row),
      liveActivity: this.schedulingOrchestrator.getWorkerLiveActivity(jobId),
      activeWorkersCount: workerSessions.filter((w) => w.isActive).length,
      workerSessions,
    };
    return {
      accepted: true,
      job,
      entry: sent.entry,
      deliveryStatus: sent.entry.deliveryStatus ?? "queued",
    };
  }

  async steerWorker(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<OrcaWorkerJob> {
    const res = await this.sendWorkerMessage(
      projectId,
      jobId,
      message,
      interrupt,
      quotes,
      attachmentIds,
    );
    return res.job;
  }

  async stopWorker(projectId: string, jobId: string): Promise<OrcaWorkerJob> {
    const ticket = this.schedulingOrchestrator.engine.getTicket(jobId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    await this.schedulingOrchestrator.stopTicket(projectId, jobId);
    const row = this.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
      .get(jobId, projectId) as WorkerJobRow | undefined;
    if (!row) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    return mapJobRow(row);
  }

  async archiveOrDeleteWorkerJob(
    projectId: string,
    jobId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ): Promise<{
    ok: true;
    jobId: string;
    mode: "archive" | "permanent";
    archivedAt: number | null;
    alreadyArchived: boolean;
  }> {
    this.projectService.requireProjectById(projectId);
    try {
      const result = await this.schedulingOrchestrator.archiveOrDeleteWorkerJob(
        projectId,
        jobId,
        options,
      );
      return {
        ok: true,
        jobId,
        mode: result.mode,
        archivedAt: result.archivedAt,
        alreadyArchived: result.alreadyArchived,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("not found")) {
        throw new ServiceError(message, 404, "JOB_NOT_FOUND");
      }
      throw err;
    }
  }

  async restoreWorkerJob(
    projectId: string,
    jobId: string,
  ): Promise<{ ok: true; jobId: string }> {
    this.projectService.requireProjectById(projectId);
    try {
      await this.schedulingOrchestrator.restoreWorkerJob(projectId, jobId);
      return { ok: true, jobId };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("not found")) {
        throw new ServiceError(message, 404, "JOB_NOT_FOUND");
      }
      throw err;
    }
  }

  listArchivedBoardItems(
    projectId: string,
    taskService: {
      listTasks: (
        projectId: string,
        filter?: { onlyArchived?: boolean },
      ) => Array<{ id: string; [key: string]: unknown }>;
    },
    workItemService?: {
      listWorkItems: (
        projectId: string,
        filter?: { onlyArchived?: boolean },
      ) => Array<{ id: string; [key: string]: unknown }>;
    },
  ): {
    jobs: OrcaWorkerJob[];
    dagTasks: Array<{ id: string; [key: string]: unknown }>;
    workItems?: Array<{ id: string; [key: string]: unknown }>;
  } {
    this.projectService.requireProjectById(projectId);
    const jobs = (
      this.db
        .prepare(
          `SELECT * FROM orca_worker_jobs
           WHERE project_id = ? AND archived_at IS NOT NULL
           ORDER BY archived_at DESC, updated_at DESC`,
        )
        .all(projectId) as WorkerJobRow[]
    ).map(mapJobRow);
    const dagTasks = taskService.listTasks(projectId, { onlyArchived: true });
    const workItems = workItemService
      ? workItemService.listWorkItems(projectId, { onlyArchived: true })
      : undefined;
    return workItems !== undefined ? { jobs, dagTasks, workItems } : { jobs, dagTasks };
  }

  async batchCleanupBoardItems(
    projectId: string,
    input: {
      jobIds: string[];
      dagTaskIds: string[];
      workItemIds?: string[];
      mode: "archive" | "permanent";
      reason?: string;
    },
    taskService: {
      getTaskById: (id: string) => { id: string; projectId: string; status: string } | null;
      archiveTask: (
        id: string,
        opts?: { mode?: "archive" | "permanent"; reason?: string },
      ) => unknown;
    },
    workItemService?: {
      getWorkItem: (
        projectId: string,
        id: string,
      ) => { id: string; status: string; archivedAt: number | null } | null;
      archiveOrDeleteWorkItem: (
        projectId: string,
        id: string,
        opts?: { mode?: "archive" | "permanent"; reason?: string },
        actor?: { userId?: string | null; memberId?: string | null },
      ) => void;
    },
  ): Promise<{
    ok: true;
    mode: "archive" | "permanent";
    cleanedJobIds: string[];
    cleanedDagTaskIds: string[];
    cleanedWorkItemIds?: string[];
    skippedJobIds: string[];
    skippedDagTaskIds: string[];
    skippedWorkItemIds?: string[];
    failedItems: Array<{ kind: "job" | "dag" | "work_item"; id: string; error: string }>;
    totalCleaned: number;
  }> {
    this.projectService.requireProjectById(projectId);
    const cleanedJobIds: string[] = [];
    const skippedJobIds: string[] = [];
    const cleanedDagTaskIds: string[] = [];
    const skippedDagTaskIds: string[] = [];
    const cleanedWorkItemIds: string[] = [];
    const skippedWorkItemIds: string[] = [];
    const failedItems: Array<{ kind: "job" | "dag" | "work_item"; id: string; error: string }> = [];

    const uniqueJobIds = Array.from(new Set(input.jobIds));
    for (const jobId of uniqueJobIds) {
      const row = this.db
        .prepare(
          "SELECT id, status, archived_at FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
        )
        .get(jobId, projectId) as
        | { id: string; status: string; archived_at: number | null }
        | undefined;
      if (!row) {
        skippedJobIds.push(jobId);
        continue;
      }
      if (
        row.status === "running" ||
        row.status === "starting" ||
        row.status === "done"
      ) {
        skippedJobIds.push(jobId);
        continue;
      }
      if (input.mode === "archive" && row.archived_at !== null) {
        skippedJobIds.push(jobId);
        continue;
      }
      try {
        await this.schedulingOrchestrator.archiveOrDeleteWorkerJob(
          projectId,
          jobId,
          { mode: input.mode, reason: input.reason },
        );
        cleanedJobIds.push(jobId);
      } catch (err) {
        failedItems.push({
          kind: "job",
          id: jobId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const uniqueDagIds = Array.from(new Set(input.dagTaskIds));
    for (const taskId of uniqueDagIds) {
      const task = taskService.getTaskById(taskId);
      if (!task || task.projectId !== projectId) {
        skippedDagTaskIds.push(taskId);
        continue;
      }
      if (task.status === "in_progress" || task.status === "done") {
        skippedDagTaskIds.push(taskId);
        continue;
      }
      if (input.mode === "archive") {
        const taskRow = this.db
          .prepare("SELECT archived_at FROM tasks WHERE id = ? LIMIT 1")
          .get(taskId) as { archived_at: number | null } | undefined;
        if (taskRow && taskRow.archived_at !== null) {
          skippedDagTaskIds.push(taskId);
          continue;
        }
      }
      try {
        taskService.archiveTask(taskId, {
          mode: input.mode,
          reason: input.reason,
        });
        cleanedDagTaskIds.push(taskId);
      } catch (err) {
        failedItems.push({
          kind: "dag",
          id: taskId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const uniqueWorkItemIds = Array.from(new Set(input.workItemIds ?? []));
    if (workItemService) {
      for (const itemId of uniqueWorkItemIds) {
        const item = workItemService.getWorkItem(projectId, itemId);
        if (!item) {
          skippedWorkItemIds.push(itemId);
          continue;
        }
        if (item.status === "done" || item.status === "in_progress") {
          skippedWorkItemIds.push(itemId);
          continue;
        }
        if (input.mode === "archive" && item.archivedAt !== null) {
          skippedWorkItemIds.push(itemId);
          continue;
        }
        try {
          workItemService.archiveOrDeleteWorkItem(projectId, itemId, {
            mode: input.mode,
            reason: input.reason,
          });
          cleanedWorkItemIds.push(itemId);
        } catch (err) {
          failedItems.push({
            kind: "work_item",
            id: itemId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    return {
      ok: true,
      mode: input.mode,
      cleanedJobIds,
      cleanedDagTaskIds,
      ...(uniqueWorkItemIds.length > 0 ? { cleanedWorkItemIds, skippedWorkItemIds } : {}),
      skippedJobIds,
      skippedDagTaskIds,
      failedItems,
      totalCleaned: cleanedJobIds.length + cleanedDagTaskIds.length + cleanedWorkItemIds.length,
    };
  }

  async batchRestoreBoardItems(
    projectId: string,
    input: { jobIds: string[]; dagTaskIds: string[]; workItemIds?: string[] },
    taskService: {
      getTaskById: (id: string) => { id: string; projectId: string } | null;
      restoreTask: (id: string) => unknown;
    },
    workItemService?: {
      restoreWorkItem: (projectId: string, id: string) => unknown;
    },
  ): Promise<{
    ok: true;
    restoredJobIds: string[];
    restoredDagTaskIds: string[];
    restoredWorkItemIds?: string[];
    totalRestored: number;
  }> {
    this.projectService.requireProjectById(projectId);
    const restoredJobIds: string[] = [];
    const restoredDagTaskIds: string[] = [];
    const restoredWorkItemIds: string[] = [];

    for (const jobId of Array.from(new Set(input.jobIds))) {
      const row = this.db
        .prepare(
          "SELECT id FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
        )
        .get(jobId, projectId) as { id: string } | undefined;
      if (!row) continue;
      await this.schedulingOrchestrator.restoreWorkerJob(projectId, jobId);
      restoredJobIds.push(jobId);
    }

    for (const taskId of Array.from(new Set(input.dagTaskIds))) {
      const task = taskService.getTaskById(taskId);
      if (!task || task.projectId !== projectId) continue;
      taskService.restoreTask(taskId);
      restoredDagTaskIds.push(taskId);
    }

    const requestedWorkItemIds = Array.from(new Set(input.workItemIds ?? []));
    if (workItemService) {
      for (const itemId of requestedWorkItemIds) {
        try {
          workItemService.restoreWorkItem(projectId, itemId);
          restoredWorkItemIds.push(itemId);
        } catch {
          // ignore missing item during batch restore
        }
      }
    }

    return {
      ok: true,
      restoredJobIds,
      restoredDagTaskIds,
      ...(requestedWorkItemIds.length > 0 ? { restoredWorkItemIds } : {}),
      totalRestored:
        restoredJobIds.length + restoredDagTaskIds.length + restoredWorkItemIds.length,
    };
  }

  private enrichJobWithTicketFidelity(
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
    } | null,
  ): OrcaWorkerJob {
    const ticket =
      preloadedTicket !== undefined
        ? preloadedTicket
        : this.schedulingOrchestrator.engine.getTicket(job.id);
    if (!ticket) return job;
    const dependencyProgress =
      this.schedulingOrchestrator.engine.getTicketDependencyProgress(job.id);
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
    };
  }

  async getWorkerLogs(
    projectId: string,
    jobId: string,
    limit = 120,
    assignmentId?: string,
  ): Promise<{
    job: OrcaWorkerJob;
    workers: WorkerSessionSummary[];
    activeWorkersCount: number;
    canSendMessage: boolean;
    cannotSendReason: string | null;
    liveActivity: WorkerLiveActivityProtocol | null;
    entries: WorkerStreamEntry[];
    messages: WorkerLogMessage[];
  }> {
    const row = this.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
      .get(jobId, projectId) as WorkerJobRow | undefined;
    if (!row) {
      throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
    }
    const ticket = this.schedulingOrchestrator.engine.getTicket(jobId);
    const workers = this.schedulingOrchestrator.getWorkerSessionSummaries(jobId);
    const activeWorkersCount = workers.filter((w) => w.isActive).length;
    const liveActivity = this.schedulingOrchestrator.getWorkerLiveActivity(jobId);
    const sendCap = this.schedulingOrchestrator.getWorkerSendCapability(ticket);
    const job: OrcaWorkerJob = this.enrichJobWithTicketFidelity(
      {
        ...mapJobRow(row),
        liveActivity,
        activeWorkersCount,
        workerSessions: workers,
      },
      ticket,
    );

    const inputs = this.schedulingOrchestrator.engine.listInputs(jobId);
    const terminalJobStatus =
      job.status === "done" || job.status === "failed" || job.status === "stopped"
        ? job.status
        : null;
    const entries = this.schedulingOrchestrator.workerStreams.listEntries(jobId, {
      limit,
      assignmentId,
      fallbackInputs: inputs,
      fallbackResultSummary: job.resultSummary,
      fallbackUpdatedAt: job.updatedAt,
      terminalJobStatus,
    });
    const messages: WorkerLogMessage[] =
      this.schedulingOrchestrator.workerStreams.toLegacyLogMessages(entries);
    if (
      job.resultSummary &&
      !entries.some(
        (e) =>
          (e.kind === "progress_report" || e.kind === "assistant_message") &&
          e.body.includes(job.resultSummary!),
      )
    ) {
      messages.push({
        role: "assistant",
        subject: "report",
        body: job.resultSummary,
        createdAt: job.updatedAt,
      });
    }
    return {
      job,
      workers,
      activeWorkersCount,
      canSendMessage: sendCap.canSendMessage,
      cannotSendReason: sendCap.cannotSendReason,
      liveActivity,
      entries,
      messages,
    };
  }
}
