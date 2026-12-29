import type Database from "better-sqlite3";
import type {
  ExecutionModelSource,
  ExecutionTelemetry,
  IntentLane,
  MandateFidelityMetadata,
  MergeConflictBrief,
  ModelCatalogOverrides,
  ModelFallbackPolicy,
  ModelPoolConfig,
  NormalizedActivityRoutingConfig,
  NormalizedCapabilityPoolsConfig,
  OutputLanguage,
  PendingCoordinatorSwitch,
  ProjectEngineType,
  SchedulingErrorCategory,
  SchedulingTaskType,
  Skill,
  SprintContract,
  StudioGlobalThreadStatus,
  TaskTypeRoutingRule,
  TicketDependencyBlockedState,
  TicketDependencyProgress,
  TicketDependencySpec,
  WorkerLiveActivityProtocol,
  WorkerSessionSummary,
  WorkspaceModeV2,
  DispatchPreset,
  OrgSettings,
} from "@gamestudio/protocol";
import type { AuthService } from "../../auth/auth-service.js";
import type { ServerConfig } from "../../config.js";
import type { SchedulingOrchestrator } from "../../scheduling/scheduling-orchestrator.js";
import type { GateReport } from "../durable-execution-service.js";
import type { EvolutionService } from "../evolution-service.js";
import type { GlobalBoardService } from "../global-board-service.js";
import type { KnowledgeItemRef } from "../project-knowledge-service.js";
import type { DispatchCompactionRecord } from "../project-ledger-service.js";
import type { ProjectService } from "../project-service.js";
import type { ReportAnnotationService } from "../report-annotation-service.js";
import type { ModelTier, ProjectMetricsPayload } from "../routing-and-skills-service.js";
import type { SkillService } from "../skill-service.js";
import type { TaskReportDiffService } from "../task-report-diff-service.js";
import type { TaskReportService } from "../task-report-service.js";
import type { WorkflowService } from "../workflow-service.js";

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
  recovery?: {
    state: "waiting_network" | "auto_retrying";
    reason: string;
    attempt: number;
    nextRetryAt: number | null;
  } | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  workspaceMode?: WorkspaceModeV2 | null;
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

export interface SettingsRow {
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

export interface ThreadRow {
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

export interface DispatchMessageRow {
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

export interface DispatchMessageRowWithRowId extends DispatchMessageRow {
  _rowid: number;
}

export interface WorkerJobRow {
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

export interface DispatcherContext {
  config: ServerConfig;
  db: Database.Database;
  projectService: ProjectService;
  skillService: SkillService;
  authService: AuthService;
  workflowService: WorkflowService;
  evolutionService: EvolutionService;
  taskReportService: TaskReportService;
  taskReportDiffService: TaskReportDiffService;
  reportAnnotationService: ReportAnnotationService;
  globalBoardService: GlobalBoardService;
  schedulingOrchestrator: SchedulingOrchestrator;
  broadcastUpdate: (projectId: string) => void;
  onProjectCreated?: (
    projectId: string,
    userId: string,
    orgTemplateSlug?: string | null,
  ) => void;
}
