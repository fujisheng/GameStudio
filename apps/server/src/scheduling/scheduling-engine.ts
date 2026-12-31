import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { ServiceError } from "../services/json-helpers.js";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  DEFAULT_TICKET_DEPENDENCY_SPEC,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  DispatchActivityIdSchema,
  DispatchDecisionRecordSchema,
  ExecutionModelSourceSchema,
  ExecutionPhaseSchema,
  ExecutionTelemetrySchema,
  FileAccessModeSchema,
  IntentLaneSchema,
  MAX_HOOK_CHAIN_DEPTH,
  MandateFidelityMetadataSchema,
  ModelCapabilityIdSchema,
  SchedulingErrorCategorySchema,
  SchedulingTaskTypeSchema,
  SessionPurposeSchema,
  SprintContractSchema,
  TaskDifficultySchema,
  TicketDependencySpecSchema,
  TokenEconomyModeSchema,
  WorkspaceModeV2Schema,
  auditCoordinatorBoundary,
  auditDependencyIntent,
  classifyDispatchActivity,
  composeFidelityAttachmentNote,
  composeFidelityMandate,
  formatCoordinatorBoundaryRejection,
  formatDependencyIntentRejection,
  formatProducerUtterancesVerbatim,
  inferSessionPurposeFromDispatch,
  isReadOnlyAnalysisRequest,
  mapLegacyWorkspaceMode,
  mapWorkspaceModeV2ToLegacy,
  normalizeWorkspacePolicyConfig,
  redactSensitiveText,
  resolveMemberRuntimePolicy,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type ExecutionModelSource,
  type ExecutionPhase,
  type ExpandedTicketGroup,
  type ExplorePlan,
  type ExploreTodoTask,
  type FileAccessMode,
  type IntentLane,
  type MandateFidelityMetadata,
  type MemberRuntimeTokenPolicy,
  type ModelCapabilityId,
  type ProducerUtterance,
  type ProjectHookRule,
  type SchedulingErrorCategory,
  type SchedulingTaskType,
  type SessionPurpose,
  type SprintContract,
  type TaskDifficulty,
  type TicketDependencyProgress,
  type TicketDependencySpec,
  type UpdateTicketDependenciesRequest,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import {
  resolveWorkerRouting,
  type ModelTier,
  type WorkerRoutingSettingsLike,
} from "../services/routing-and-skills-service.js";
import type { ProviderFailoverProfile } from "./acp-provider-registry.js";
import type { QuotaCooldownRegistry } from "./model-failover.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";
import { isParallelResearchTicket } from "./concurrency-policy.js";
import {
  computeCriticalPathLaunchScore,
  evaluateAllWaitingDeps,
  evaluateDependentsOfUpstream,
  evaluateTicketDependencies,
  findActiveBarrierTargets,
  getTicketDependencyProgress,
  isUpstreamEdgeSatisfied,
  parseDependencyBlocked,
  parseDependencySpec,
  syncDependsOnJsonMirror,
  upsertDependencyEdges,
  validateNewDependencyEdges,
  type DependencyEvalAction,
} from "./dependency-manager.js";
import { EFFECT_DEAD_LETTER_DUE_AT, type EffectsQueue } from "./effects-queue.js";
import type { WorkerSlots } from "./worker-slots.js";
import type {
  AssignmentStatus,
  FastRouteResult,
  InputKind,
  RouteDecisionItem,
  RouteDecisionResult,
  SchedulingAssignment,
  SchedulingInput,
  SchedulingTicket,
  TicketReport,
  TicketStatus,
  WorkspaceMode,
} from "./types.js";

interface TicketRow {
  id: string;
  project_id: string;
  title: string;
  mandate: string;
  producer_verbatim?: string | null;
  coordinator_summary?: string | null;
  mandate_fidelity_json?: string | null;
  role_label: string;
  task_type?: string | null;
  activity_id?: string | null;
  task_difficulty?: string | null;
  required_capabilities_json?: string | null;
  dispatch_decision_json?: string | null;
  status: TicketStatus;
  workspace_mode: WorkspaceMode;
  workspace_id?: string | null;
  access_mode?: string | null;
  requested_workspace_mode?: string | null;
  full_checkout_reason?: string | null;
  worktree_path: string | null;
  branch_name: string | null;
  base_git_ref: string | null;
  target_branch: string | null;
  merge_commit_sha: string | null;
  retained_reason: string | null;
  depends_on_json: string;
  dependency_spec_json?: string | null;
  dependency_blocked_json?: string | null;
  drain_defer_count?: number | null;
  origin_message_id: string | null;
  owner_member_id?: string | null;
  initiator_member_id?: string | null;
  session_purpose?: string | null;
  item_id?: string | null;
  mission_id?: string | null;
  batch_id?: string | null;
  worktree_gc_after?: number | null;
  active_assignment_id: string | null;
  provider_id: string;
  model_id: string | null;
  model_effort?: string | null;
  model_tier?: string | null;
  model_source?: string | null;
  latest_report_json: string | null;
  human_action: string | null;
  handed_back_triggers_json: string;
  capsule_message_id?: string | null;
  origin_scope?: "project" | "studio_global" | null;
  origin_global_message_id?: string | null;
  global_capsule_message_id?: string | null;
  intent_lane?: string | null;
  sprint_contract_json?: string | null;
  explore_plan_id?: string | null;
  hook_depth?: number | null;
  error_category?: string | null;
  error_detail_json?: string | null;
  requires_user_action?: number | null;
  execution_phase?: string | null;
  execution_telemetry_json?: string | null;
  archived_at?: number | null;
  archived_reason?: string | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

interface AssignmentRow {
  id: string;
  ticket_id: string;
  attempt_no: number;
  role: "worker" | "integrator";
  provider_id: string;
  model_id: string | null;
  model_effort?: string | null;
  driver_session_id: string | null;
  status: AssignmentStatus;
  last_error: string | null;
  error_category?: string | null;
  error_detail_json?: string | null;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
}

interface InputRow {
  id: string;
  ticket_id: string;
  trigger_id: string;
  kind: InputKind;
  from_human: number;
  text: string;
  delivered_at: number | null;
  read_at: number | null;
  handed_back_at: number | null;
  created_at: number;
}

const TERMINAL_TICKET_STATUSES = new Set<TicketStatus>(["merged", "stopped"]);
const MERGE_HANDOFF_TICKET_STATUSES = new Set<TicketStatus>([
  "ready_to_merge",
  "merging",
  "merge_blocked",
]);
const NON_ATTACHABLE_STATUSES = new Set<TicketStatus>([
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "merged",
  "stopped",
  "failed",
  "blocked",
]);

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTicketRow(row: TicketRow): SchedulingTicket {
  const parsedTaskType = row.task_type
    ? SchedulingTaskTypeSchema.safeParse(row.task_type)
    : null;
  const parsedModelSource = row.model_source
    ? ExecutionModelSourceSchema.safeParse(row.model_source)
    : null;
  const modelTier: ModelTier =
    row.model_tier === "t1" || row.model_tier === "t2" || row.model_tier === "t3"
      ? row.model_tier
      : "t2";
  const parsedFidelityRaw = parseJsonSafe<unknown>(row.mandate_fidelity_json, null);
  const parsedFidelity = parsedFidelityRaw
    ? MandateFidelityMetadataSchema.safeParse(parsedFidelityRaw)
    : null;
  const parsedIntentLane = row.intent_lane
    ? IntentLaneSchema.safeParse(row.intent_lane)
    : null;
  const parsedSprintRaw = parseJsonSafe<unknown>(row.sprint_contract_json, null);
  const parsedSprintContract = parsedSprintRaw
    ? SprintContractSchema.safeParse(parsedSprintRaw)
    : null;
  const parsedActivity = row.activity_id
    ? DispatchActivityIdSchema.safeParse(row.activity_id)
    : null;
  const parsedDifficulty = row.task_difficulty
    ? TaskDifficultySchema.safeParse(row.task_difficulty)
    : null;
  const rawReqCaps = parseJsonSafe<unknown[]>(row.required_capabilities_json, []);
  const requiredCapabilities: ModelCapabilityId[] = Array.isArray(rawReqCaps)
    ? rawReqCaps.filter((c): c is ModelCapabilityId => ModelCapabilityIdSchema.safeParse(c).success)
    : [];
  const rawDecision = parseJsonSafe<unknown>(row.dispatch_decision_json, null);
  const parsedDecision = rawDecision
    ? DispatchDecisionRecordSchema.safeParse(rawDecision)
    : null;
  const parsedErrorCategory = row.error_category
    ? SchedulingErrorCategorySchema.safeParse(row.error_category)
    : null;
  const parsedErrorDetailRaw = parseJsonSafe<Record<string, unknown> | null>(
    row.error_detail_json,
    null,
  );
  const parsedExecutionPhase = row.execution_phase
    ? ExecutionPhaseSchema.safeParse(row.execution_phase)
    : null;
  const rawTelemetry = parseJsonSafe<unknown>(row.execution_telemetry_json, null);
  const parsedTelemetry = rawTelemetry
    ? ExecutionTelemetrySchema.safeParse(rawTelemetry)
    : null;
  const parsedAccessMode = row.access_mode
    ? FileAccessModeSchema.safeParse(row.access_mode)
    : null;
  const parsedRequestedWsMode = row.requested_workspace_mode
    ? WorkspaceModeV2Schema.safeParse(row.requested_workspace_mode)
    : null;
  const safeRetainedReason = row.retained_reason
    ? redactSensitiveText(row.retained_reason)
    : null;
  const safeErrorSummary = parsedTelemetry?.success && parsedTelemetry.data.errorSummary
    ? redactSensitiveText(parsedTelemetry.data.errorSummary).slice(0, 500)
    : safeRetainedReason
      ? safeRetainedReason.slice(0, 500)
      : null;
  const parsedPurpose = row.session_purpose
    ? SessionPurposeSchema.safeParse(row.session_purpose)
    : null;
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    mandate: row.mandate,
    producerVerbatim: row.producer_verbatim ?? null,
    coordinatorSummary: row.coordinator_summary ?? null,
    mandateFidelity: parsedFidelity?.success ? parsedFidelity.data : null,
    roleLabel: row.role_label,
    taskType: parsedTaskType?.success ? parsedTaskType.data : "coding",
    ...(parsedActivity?.success ? { activityId: parsedActivity.data } : {}),
    taskDifficulty: parsedDifficulty?.success ? parsedDifficulty.data : "medium",
    requiredCapabilities,
    dispatchDecision: parsedDecision?.success ? parsedDecision.data : null,
    status: row.status,
    workspaceMode: row.workspace_mode,
    workspaceId: row.workspace_id ?? null,
    accessMode: parsedAccessMode?.success ? parsedAccessMode.data : null,
    requestedWorkspaceMode: parsedRequestedWsMode?.success
      ? parsedRequestedWsMode.data
      : null,
    fullCheckoutReason: row.full_checkout_reason ?? null,
    worktreePath: row.worktree_path,
    branchName: row.branch_name,
    baseGitRef: row.base_git_ref,
    targetBranch: row.target_branch,
    mergeCommitSha: row.merge_commit_sha,
    retainedReason: safeRetainedReason,
    dependsOn: parseJsonSafe<string[]>(row.depends_on_json, []),
    dependencySpec: row.dependency_spec_json
      ? parseDependencySpec(row.dependency_spec_json)
      : null,
    dependencyBlocked: parseDependencyBlocked(row.dependency_blocked_json),
    drainDeferCount:
      typeof row.drain_defer_count === "number" ? row.drain_defer_count : 0,
    originMessageId: row.origin_message_id,
    ownerMemberId: row.owner_member_id ?? null,
    initiatorMemberId: row.initiator_member_id ?? row.owner_member_id ?? null,
    sessionPurpose: parsedPurpose?.success ? parsedPurpose.data : "implement",
    itemId: row.item_id ?? null,
    missionId: row.mission_id ?? null,
    batchId: row.batch_id ?? null,
    worktreeGcAfter: row.worktree_gc_after ?? null,
    activeAssignmentId: row.active_assignment_id,
    providerId: row.provider_id,
    modelId: row.model_id,
    modelEffort: row.model_effort?.trim() || null,
    modelTier,
    modelSource: parsedModelSource?.success
      ? parsedModelSource.data
      : "executor_default",
    latestReport: parseJsonSafe<TicketReport | null>(row.latest_report_json, null),
    humanAction: row.human_action,
    handedBackTriggers: parseJsonSafe<string[]>(row.handed_back_triggers_json, []),
    capsuleMessageId: row.capsule_message_id ?? null,
    originScope: row.origin_scope === "studio_global" ? "studio_global" : "project",
    originGlobalMessageId: row.origin_global_message_id ?? null,
    globalCapsuleMessageId: row.global_capsule_message_id ?? null,
    intentLane: parsedIntentLane?.success ? parsedIntentLane.data : null,
    sprintContract: parsedSprintContract?.success ? parsedSprintContract.data : null,
    explorePlanId: row.explore_plan_id ?? null,
    hookDepth: typeof row.hook_depth === "number" ? row.hook_depth : 0,
    errorCategory: parsedErrorCategory?.success ? parsedErrorCategory.data : null,
    errorDetail: parsedErrorDetailRaw && typeof parsedErrorDetailRaw === "object" ? parsedErrorDetailRaw : null,
    errorSummary: safeErrorSummary,
    requiresUserAction: Number(row.requires_user_action ?? 0) === 1,
    executionPhase: parsedExecutionPhase?.success ? parsedExecutionPhase.data : null,
    telemetry: parsedTelemetry?.success ? parsedTelemetry.data : null,
    archivedAt: row.archived_at ?? null,
    archivedReason: row.archived_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
  };
}

function mapAssignmentRow(row: AssignmentRow): SchedulingAssignment {
  const parsedErrCat = row.error_category
    ? SchedulingErrorCategorySchema.safeParse(row.error_category)
    : null;
  const parsedErrDetail = parseJsonSafe<Record<string, unknown> | null>(
    row.error_detail_json,
    null,
  );
  return {
    id: row.id,
    ticketId: row.ticket_id,
    attemptNo: row.attempt_no,
    role: row.role,
    providerId: row.provider_id,
    modelId: row.model_id,
    modelEffort: row.model_effort?.trim() || null,
    driverSessionId: row.driver_session_id,
    status: row.status,
    lastError: row.last_error ? redactSensitiveText(row.last_error) : null,
    errorCategory: parsedErrCat?.success ? parsedErrCat.data : null,
    errorDetail: parsedErrDetail && typeof parsedErrDetail === "object" ? parsedErrDetail : null,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
  };
}

function mapInputRow(row: InputRow): SchedulingInput {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    triggerId: row.trigger_id,
    kind: row.kind,
    fromHuman: row.from_human === 1,
    text: row.text,
    deliveredAt: row.delivered_at,
    readAt: row.read_at,
    handedBackAt: row.handed_back_at,
    createdAt: row.created_at,
  };
}

function shortId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export interface MemberBatchTicketItemInput {
  itemId?: string | null;
  title: string;
  mandate: string;
  roleLabel?: string;
  taskType?: SchedulingTaskType;
  sessionPurpose?: SessionPurpose;
  providerId?: string;
  modelId?: string | null;
  modelEffort?: string | null;
  dependsOnTicketIds?: string[];
  localKey?: string;
  dependsOnKeys?: string[];
  dependencySpec?: Partial<TicketDependencySpec>;
  summaryRef?: string;
  artifactIds?: string[];
  worktreeGcAfter?: number | null;
}

export interface CreateBatchTicketsForMemberInput {
  projectId: string;
  ownerMemberId: string;
  initiatorMemberId?: string | null;
  missionId?: string | null;
  batchId?: string | null;
  items: MemberBatchTicketItemInput[];
  isHumanActor?: boolean;
}

export interface CreateBatchTicketsForMemberResult {
  batchId: string;
  missionId: string | null;
  tickets: Array<{
    ticketId: string;
    title: string;
    status: TicketStatus;
    itemId: string | null;
    dependsOnTicketIds: string[];
  }>;
}

export interface SchedulingEngineDefaults {
  defaultProviderId?: string;
  defaultModelId?: string | null;
  resolveRoutingSettings?: () => WorkerRoutingSettingsLike;
  resolveDispatchContext?: () => {
    providers: ReadonlyArray<DiscoveredProviderInfo>;
    profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
    cooldowns?: QuotaCooldownRegistry;
  };
  shouldRunSerialPostReviewOrApproval?: (ticket: SchedulingTicket) => boolean;
  onTicketChanged?: (ticketId: string) => void;
  onDependencyActions?: (actions: DependencyEvalAction[]) => void;
}

const READ_ONLY_REVIEW_OR_DOC_RE =
  /文档审阅|审阅文档|方案审阅|只读审阅|只读检查|代码走读|\bdoc(?:ument)?\s*review\b|\bread[- ]?only\s*(?:review|audit|check|inspect)\b/i;
const MUTATION_INTENT_RE =
  /修复|排查并修复|Bug|重构|实现功能|开发落地|编写代码|修改代码|改动代码|前端实现|后端实现|接口开发|数据库迁移|打包|发布至|部署|\b(implement|bugfix|fix bug|refactor|migrate|build apk|release|deploy)\b/i;

/** Identifies pure read-only research or doc-review tickets eligible to skip code gates and grace sessions. */
export function isReadOnlyNonCodingTicket(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "roleLabel" | "taskType">,
): boolean {
  if (isParallelResearchTicket(ticket)) {
    return true;
  }
  const combined = `${ticket.title ?? ""}\n${ticket.mandate ?? ""}`;
  if (MUTATION_INTENT_RE.test(combined)) {
    return false;
  }
  return READ_ONLY_REVIEW_OR_DOC_RE.test(combined);
}

function readProjectWorkspacePolicyFromDb(db: Database.Database, projectId: string) {
  try {
    const row = db
      .prepare("SELECT workspace_policy_json FROM project_org_configs WHERE project_id = ?")
      .get(projectId) as { workspace_policy_json?: string | null } | undefined;
    if (!row?.workspace_policy_json) return DEFAULT_WORKSPACE_POLICY_CONFIG;
    return normalizeWorkspacePolicyConfig(JSON.parse(row.workspace_policy_json));
  } catch {
    return DEFAULT_WORKSPACE_POLICY_CONFIG;
  }
}

function resolveInitialWorkspaceSpec(
  db: Database.Database,
  projectId: string,
  params: {
    title: string;
    mandate: string;
    roleLabel: string;
    taskType?: SchedulingTaskType;
    workspaceMode?: WorkspaceMode;
    requestedWorkspaceMode?: WorkspaceModeV2 | null;
    accessMode?: FileAccessMode | null;
    fullCheckoutReason?: string | null;
  },
): {
  workspaceMode: WorkspaceMode;
  requestedWorkspaceMode: WorkspaceModeV2 | null;
  accessMode: FileAccessMode;
  fullCheckoutReason: string | null;
} {
  const policy = readProjectWorkspacePolicyFromDb(db, projectId);
  const explicitV2 = params.requestedWorkspaceMode ?? null;
  if (explicitV2) {
    const accessMode: FileAccessMode =
      params.accessMode ??
      (explicitV2 === "shared_readonly"
        ? "readonly"
        : explicitV2 === "full_worktree"
          ? "full_write"
          : "scoped_write");
    return {
      workspaceMode: mapWorkspaceModeV2ToLegacy(explicitV2),
      requestedWorkspaceMode: explicitV2,
      accessMode,
      fullCheckoutReason: params.fullCheckoutReason ?? null,
    };
  }
  if (params.workspaceMode === "isolated_worktree") {
    const mode = policy.defaultMode === "shared_readonly" ? "adaptive_worktree" : policy.defaultMode;
    return {
      workspaceMode: "isolated_worktree",
      requestedWorkspaceMode: mode,
      accessMode:
        params.accessMode ?? (mode === "full_worktree" ? "full_write" : "scoped_write"),
      fullCheckoutReason: params.fullCheckoutReason ?? null,
    };
  }
  if (params.workspaceMode === "serial_shared") {
    const explicitWrite =
      params.accessMode === "scoped_write" || params.accessMode === "full_write";
    const readOnly =
      params.accessMode === "readonly" ||
      (!explicitWrite &&
        params.taskType !== "coding" &&
        (isReadOnlyAnalysisRequest(`${params.title}\n${params.mandate}`) ||
          isParallelResearchTicket(params)));
    return {
      workspaceMode: "serial_shared",
      requestedWorkspaceMode: readOnly
        ? (policy.readonlyMode ?? "shared_readonly")
        : null,
      accessMode: params.accessMode ?? (readOnly ? "readonly" : "scoped_write"),
      fullCheckoutReason: params.fullCheckoutReason ?? null,
    };
  }
  const combined = `${params.title}\n${params.mandate}`;
  const explicitWrite =
    params.accessMode === "scoped_write" || params.accessMode === "full_write";
  if (
    !explicitWrite &&
    (params.accessMode === "readonly" ||
      isReadOnlyAnalysisRequest(combined) ||
      isParallelResearchTicket(params))
  ) {
    const roMode = policy.readonlyMode ?? "shared_readonly";
    return {
      workspaceMode: mapWorkspaceModeV2ToLegacy(roMode),
      requestedWorkspaceMode: roMode,
      accessMode: "readonly",
      fullCheckoutReason: params.fullCheckoutReason ?? null,
    };
  }
  const defMode = mapLegacyWorkspaceMode(policy.defaultMode) ?? "adaptive_worktree";
  return {
    workspaceMode: mapWorkspaceModeV2ToLegacy(defMode),
    requestedWorkspaceMode: defMode,
    accessMode:
      params.accessMode ?? (defMode === "full_worktree" ? "full_write" : "scoped_write"),
    fullCheckoutReason: params.fullCheckoutReason ?? null,
  };
}

function serializeRedactedErrorDetail(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null;
  try {
    return redactSensitiveText(JSON.stringify(detail)).slice(0, 2000);
  } catch {
    return null;
  }
}

/**
 * Pure synchronous domain engine for Ticket/Assignment lifecycle, routing, handback & fast-path.
 * Every state mutation runs in an atomic SQLite transaction and enqueues durable Effects before commit.
 */
export class SchedulingEngine {
  private defaultProviderId: string;
  private defaultModelId: string | null;
  private readonly resolveRoutingSettings?: () => WorkerRoutingSettingsLike;
  private readonly resolveDispatchContext?: SchedulingEngineDefaults["resolveDispatchContext"];
  private readonly shouldRunSerialPostReviewOrApproval?: (
    ticket: SchedulingTicket,
  ) => boolean;
  private readonly onTicketChanged?: (ticketId: string) => void;
  private readonly onDependencyActions?: (actions: DependencyEvalAction[]) => void;

  constructor(
    private readonly db: Database.Database,
    private readonly effects: EffectsQueue,
    private readonly slots: WorkerSlots,
    defaults: SchedulingEngineDefaults = {},
  ) {
    this.defaultProviderId = defaults.defaultProviderId ?? "antigravity";
    this.defaultModelId = defaults.defaultModelId ?? null;
    this.resolveRoutingSettings = defaults.resolveRoutingSettings;
    this.resolveDispatchContext = defaults.resolveDispatchContext;
    this.shouldRunSerialPostReviewOrApproval =
      defaults.shouldRunSerialPostReviewOrApproval;
    this.onTicketChanged = defaults.onTicketChanged;
    this.onDependencyActions = defaults.onDependencyActions;
  }

  resolveProjectRuntimePolicy(projectId: string): MemberRuntimeTokenPolicy {
    try {
      const row = this.db
        .prepare(
          "SELECT token_economy_mode FROM project_org_configs WHERE project_id = ? LIMIT 1",
        )
        .get(projectId) as { token_economy_mode?: string | null } | undefined;
      const parsed = TokenEconomyModeSchema.safeParse(row?.token_economy_mode ?? null);
      if (parsed.success) {
        return resolveMemberRuntimePolicy(parsed.data);
      }
    } catch {
      // Fallback safely to balanced defaults if table is absent in minimal fixtures
    }
    return DEFAULT_MEMBER_RUNTIME_POLICY;
  }

  private computeWorktreeGcAfter(
    projectId: string,
    status: TicketStatus,
    now: number,
  ): number | null {
    if (status === "merged") {
      return now;
    }
    if (status === "failed" || status === "stopped") {
      return now + this.resolveProjectRuntimePolicy(projectId).failedWorktreeRetentionMs;
    }
    return null;
  }

  listExpiredWorktreeGcTickets(
    now = Date.now(),
    options?: { projectId?: string },
  ): SchedulingTicket[] {
    const scopedProjectId = options?.projectId?.trim() || undefined;
    const rows = (
      scopedProjectId
        ? this.db
            .prepare(
              `SELECT * FROM scheduling_tickets
               WHERE project_id = ?
                 AND worktree_gc_after IS NOT NULL
                 AND worktree_gc_after <= ?
                 AND status IN ('merged', 'failed', 'stopped')
               ORDER BY worktree_gc_after ASC`,
            )
            .all(scopedProjectId, now)
        : this.db
            .prepare(
              `SELECT * FROM scheduling_tickets
               WHERE worktree_gc_after IS NOT NULL
                 AND worktree_gc_after <= ?
                 AND status IN ('merged', 'failed', 'stopped')
               ORDER BY worktree_gc_after ASC`,
            )
            .all(now)
    ) as TicketRow[];
    return rows.map(mapTicketRow);
  }

  attachTicketOrgMetadata(
    ticketId: string,
    patch: {
      ownerMemberId?: string | null;
      initiatorMemberId?: string | null;
      sessionPurpose?: SessionPurpose;
      itemId?: string | null;
      missionId?: string | null;
      batchId?: string | null;
      worktreeGcAfter?: number | null;
    },
  ): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.ownerMemberId !== undefined) {
      sets.push("owner_member_id = ?");
      vals.push(patch.ownerMemberId);
    }
    if (patch.initiatorMemberId !== undefined) {
      sets.push("initiator_member_id = ?");
      vals.push(patch.initiatorMemberId);
    }
    if (patch.sessionPurpose !== undefined) {
      sets.push("session_purpose = ?");
      vals.push(patch.sessionPurpose);
    }
    if (patch.itemId !== undefined) {
      sets.push("item_id = ?");
      vals.push(patch.itemId);
    }
    if (patch.missionId !== undefined) {
      sets.push("mission_id = ?");
      vals.push(patch.missionId);
    }
    if (patch.batchId !== undefined) {
      sets.push("batch_id = ?");
      vals.push(patch.batchId);
    }
    if (patch.worktreeGcAfter !== undefined) {
      sets.push("worktree_gc_after = ?");
      vals.push(patch.worktreeGcAfter);
    }
    if (sets.length === 0) return;
    sets.push("updated_at = ?");
    vals.push(Date.now(), ticketId);
    this.db
      .prepare(`UPDATE scheduling_tickets SET ${sets.join(", ")} WHERE id = ?`)
      .run(...vals);
  }

  /** Resolves unfinished upstream work_item_dependencies into ticket IDs and optional intra-batch localKeys. */
  private resolveWorkItemUpstreamTicketDeps(
    projectId: string,
    itemId: string | null | undefined,
    batchItemKeyMap?: ReadonlyMap<string, string>,
  ): { ticketIds: string[]; localKeys: string[] } {
    if (!itemId?.trim()) {
      return { ticketIds: [], localKeys: [] };
    }
    const cleanItemId = itemId.trim();
    const ticketIds = new Set<string>();
    const localKeys = new Set<string>();
    try {
      const upstreamItems = this.db
        .prepare(
          `SELECT d.depends_on_item_id
           FROM work_item_dependencies d
           JOIN work_items u ON u.id = d.depends_on_item_id
           WHERE d.item_id = ?
             AND u.project_id = ?
             AND u.archived_at IS NULL
             AND u.status NOT IN ('done', 'canceled')`,
        )
        .all(cleanItemId, projectId) as Array<{ depends_on_item_id: string }>;

      const linkedDirectStmt = this.db.prepare(
        `SELECT id FROM scheduling_tickets
         WHERE project_id = ? AND item_id = ? AND archived_at IS NULL AND status != 'merged'`,
      );
      const linkedViaTableStmt = this.db.prepare(
        `SELECT t.id
         FROM work_item_links l
         JOIN scheduling_tickets t ON t.id = l.ref
         WHERE l.item_id = ? AND l.kind = 'ticket'
           AND t.project_id = ? AND t.archived_at IS NULL AND t.status != 'merged'`,
      );

      for (const up of upstreamItems) {
        const upItemId = up.depends_on_item_id;
        const batchKey = batchItemKeyMap?.get(upItemId);
        if (batchKey) {
          localKeys.add(batchKey);
        }
        const directRows = linkedDirectStmt.all(projectId, upItemId) as Array<{ id: string }>;
        for (const r of directRows) ticketIds.add(r.id);
        const linkRows = linkedViaTableStmt.all(upItemId, projectId) as Array<{ id: string }>;
        for (const r of linkRows) ticketIds.add(r.id);
      }
    } catch {
      // ignore stripped schemas missing work_item_dependencies/work_items/work_item_links
    }
    return {
      ticketIds: Array.from(ticketIds),
      localKeys: Array.from(localKeys),
    };
  }

  /** Creates a direct worker ticket linked to a Work Item without coordinator boundary routing. */
  createDirectTicketForItem(input: {
    projectId: string;
    title: string;
    mandate: string;
    roleLabel?: string;
    taskType?: SchedulingTaskType;
    providerId?: string;
    modelId?: string | null;
    modelEffort?: string | null;
    workspaceMode?: WorkspaceMode;
    requestedWorkspaceMode?: WorkspaceModeV2 | null;
    accessMode?: FileAccessMode | null;
    fullCheckoutReason?: string | null;
    ownerMemberId: string;
    initiatorMemberId?: string | null;
    sessionPurpose?: SessionPurpose;
    itemId?: string | null;
    missionId?: string | null;
    batchId?: string | null;
    worktreeGcAfter?: number | null;
    dependsOnTicketIds?: string[];
  }): { ticketId: string } {
    const now = Date.now();
    const ticketId = shortId("tkt");
    const assignmentId = shortId("asg");
    const inputId = shortId("inp");
    const roleLabel = input.roleLabel?.trim() || "开发";
    const dispatchCtx = this.resolveDispatchContext?.();
    const liveRouting = resolveWorkerRouting({
      explicitTaskType: input.taskType,
      roleLabel,
      taskTitle: input.title.trim(),
      goalMd: input.mandate.trim(),
      attemptNo: 1,
      explicitProviderId: input.providerId,
      explicitModelId: input.modelId,
      settings: this.getLiveRoutingSettings(),
      providers: dispatchCtx?.providers,
      profilesByProvider: dispatchCtx?.profilesByProvider,
      cooldowns: dispatchCtx?.cooldowns,
    });
    const effectiveModelEffort = input.modelEffort?.trim() || liveRouting.modelEffort || "";
    const explicitDeps = Array.isArray(input.dependsOnTicketIds)
      ? input.dependsOnTicketIds.map((d) => d.trim()).filter(Boolean)
      : [];
    const wiDeps = this.resolveWorkItemUpstreamTicketDeps(input.projectId, input.itemId);
    const resolvedDependsOn = Array.from(
      new Set([...explicitDeps, ...wiDeps.ticketIds].filter((id) => id !== ticketId)),
    );
    const depSpec: TicketDependencySpec = TicketDependencySpecSchema.parse(
      DEFAULT_TICKET_DEPENDENCY_SPEC,
    );

    if (resolvedDependsOn.length > 0) {
      const graphValidation = validateNewDependencyEdges(this.db, {
        projectId: input.projectId,
        ticketId,
        dependsOnIds: resolvedDependsOn,
      });
      if (!graphValidation.valid) {
        throw new ServiceError(
          graphValidation.reason ?? "Invalid dependency edges",
          400,
          "INVALID_DEPENDENCY_UPDATE",
        );
      }
    }

    let hasUnmetDep = false;
    for (const depId of resolvedDependsOn) {
      const depRow = this.db
        .prepare(
          `SELECT id, project_id, title, mandate, role_label, task_type, status, retained_reason,
                  provider_id, model_id, active_assignment_id, archived_at, ended_at,
                  dependency_spec_json, dependency_blocked_json, drain_defer_count
           FROM scheduling_tickets WHERE id = ?`,
        )
        .get(depId) as
        | {
            id: string;
            project_id: string;
            title: string;
            mandate: string;
            role_label: string;
            task_type: string | null;
            status: TicketStatus;
            retained_reason: string | null;
            provider_id: string;
            model_id: string | null;
            active_assignment_id: string | null;
            archived_at: number | null;
            ended_at: number | null;
            dependency_spec_json: string | null;
            dependency_blocked_json: string | null;
            drain_defer_count: number | null;
          }
        | undefined;
      if (!isUpstreamEdgeSatisfied("merged", depRow)) {
        hasUnmetDep = true;
        break;
      }
    }
    const initialStatus: TicketStatus = hasUnmetDep ? "waiting_deps" : "queued";
    const initialWorkspace = resolveInitialWorkspaceSpec(this.db, input.projectId, {
      title: input.title.trim(),
      mandate: input.mandate.trim(),
      roleLabel,
      taskType: liveRouting.taskType,
      workspaceMode: input.workspaceMode,
      requestedWorkspaceMode: input.requestedWorkspaceMode,
      accessMode: input.accessMode,
      fullCheckoutReason: input.fullCheckoutReason,
    });
    const resolvedInitiator = input.initiatorMemberId ?? input.ownerMemberId;
    const resolvedSessionPurpose: SessionPurpose = inferSessionPurposeFromDispatch({
      explicitPurpose: input.sessionPurpose,
      hasItemId: Boolean(input.itemId),
      taskType: liveRouting.taskType,
      roleLabel,
    });
    let postCreateDepActions: DependencyEvalAction[] = [];

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, producer_verbatim, coordinator_summary,
             role_label, task_type, activity_id, task_difficulty, required_capabilities_json, dispatch_decision_json,
             status, workspace_mode, requested_workspace_mode, access_mode, full_checkout_reason,
             depends_on_json, active_assignment_id,
             provider_id, model_id, model_effort, model_tier, model_source,
             owner_member_id, initiator_member_id, session_purpose, item_id, mission_id, batch_id, worktree_gc_after, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ticketId,
          input.projectId,
          input.title.trim(),
          input.mandate.trim(),
          input.mandate.trim(),
          input.title.trim(),
          roleLabel,
          liveRouting.taskType,
          liveRouting.activityId ?? "",
          liveRouting.taskDifficulty ?? "medium",
          JSON.stringify(liveRouting.requiredCapabilities ?? []),
          liveRouting.dispatchDecision ? JSON.stringify(liveRouting.dispatchDecision) : null,
          initialStatus,
          initialWorkspace.workspaceMode,
          initialWorkspace.requestedWorkspaceMode,
          initialWorkspace.accessMode,
          initialWorkspace.fullCheckoutReason,
          JSON.stringify(resolvedDependsOn),
          hasUnmetDep ? null : assignmentId,
          liveRouting.providerId,
          liveRouting.modelId,
          effectiveModelEffort,
          liveRouting.modelTier,
          liveRouting.modelSource,
          input.ownerMemberId,
          resolvedInitiator,
          resolvedSessionPurpose,
          input.itemId ?? null,
          input.missionId ?? null,
          input.batchId ?? null,
          input.worktreeGcAfter ?? null,
          now,
          now,
        );

      if (resolvedDependsOn.length > 0) {
        upsertDependencyEdges(this.db, ticketId, resolvedDependsOn, depSpec, now);
      }

      if (!hasUnmetDep) {
        this.db
          .prepare(
            `INSERT INTO scheduling_assignments (
               id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
             ) VALUES (?, ?, 1, 'worker', ?, ?, ?, 'pending', ?)`,
          )
          .run(assignmentId, ticketId, liveRouting.providerId, liveRouting.modelId, effectiveModelEffort, now);
      }

      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'origin', 1, ?, ?)`,
        )
        .run(inputId, ticketId, input.itemId ? `wi-${input.itemId}` : `direct-${ticketId}`, input.mandate.trim(), now);

      if (!hasUnmetDep) {
        this.effects.enqueue("launch_assignment", ticketId, {
          projectId: input.projectId,
          ticketId,
          assignmentId,
          priorityHuman: true,
        });
      } else {
        postCreateDepActions = evaluateTicketDependencies(
          this.db,
          this.effects,
          ticketId,
          now,
        );
      }
      this.onTicketChanged?.(ticketId);
    })();
    if (postCreateDepActions.length > 0) {
      this.onDependencyActions?.(postCreateDepActions);
    }
    return { ticketId };
  }

  /** Creates a batch DAG of execution tickets for any human or bot member, propagating work_item_dependencies. */
  createBatchTicketsForMember(
    input: CreateBatchTicketsForMemberInput,
  ): CreateBatchTicketsForMemberResult {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ServiceError("items must contain at least 1 ticket", 400, "INVALID_BATCH_INPUT");
    }
    const batchId = input.batchId?.trim() || shortId("batch");
    const missionId = input.missionId ?? null;

    const batchItemKeyMap = new Map<string, string>();
    const effectiveKeys = input.items.map((item) => {
      const explicitKey = item.localKey?.trim();
      const itemId = item.itemId?.trim() || null;
      const key = explicitKey || (itemId ? `__wi:${itemId}` : undefined);
      if (itemId && key && !batchItemKeyMap.has(itemId)) {
        batchItemKeyMap.set(itemId, key);
      }
      return key;
    });

    const decisions: RouteDecisionItem[] = input.items.map((item, idx) => {
      const itemId = item.itemId?.trim() || null;
      const selfKey = effectiveKeys[idx];
      const wiDeps = this.resolveWorkItemUpstreamTicketDeps(
        input.projectId,
        itemId,
        batchItemKeyMap,
      );
      const mergedDependsOn = Array.from(
        new Set([...(item.dependsOnTicketIds ?? []), ...wiDeps.ticketIds]),
      );
      const mergedDepKeys = Array.from(
        new Set(
          [...(item.dependsOnKeys ?? []), ...wiDeps.localKeys].filter(
            (k) => !selfKey || k !== selfKey,
          ),
        ),
      );
      const parsedTaskType = item.taskType
        ? SchedulingTaskTypeSchema.safeParse(item.taskType)
        : null;
      return {
        kind: "accept" as const,
        triggerId: itemId ? `wi-${itemId}` : `member-batch-${batchId}-${idx}`,
        title: item.title,
        mandate: item.mandate,
        roleLabel: item.roleLabel,
        taskType: parsedTaskType?.success ? parsedTaskType.data : undefined,
        sessionPurpose: item.sessionPurpose,
        providerId: item.providerId,
        modelId: item.modelId,
        modelEffort: item.modelEffort,
        localKey: selfKey,
        dependsOn: mergedDependsOn.length > 0 ? mergedDependsOn : undefined,
        dependsOnKeys: mergedDepKeys.length > 0 ? mergedDepKeys : undefined,
        dependencySpec: item.dependencySpec,
        priorityHuman: input.isHumanActor === true,
        ownerMemberId: input.ownerMemberId,
        initiatorMemberId: input.initiatorMemberId ?? input.ownerMemberId,
        itemId,
        missionId,
        batchId,
        worktreeGcAfter: item.worktreeGcAfter ?? null,
      };
    });

    const results = this.routeBatch(input.projectId, decisions, {
      missionId,
      batchId,
      isHumanActor: input.isHumanActor === true,
      skipCoordinatorBoundaryAudit: input.isHumanActor === true,
      skipDependencyIntentAudit: true,
    });

    const refused = results.find((r) => !r.accepted);
    if (refused) {
      throw new ServiceError(
        refused.refusedReason || "Failed to dispatch batch ticket",
        400,
        "BATCH_DISPATCH_REFUSED",
      );
    }

    const tickets: CreateBatchTicketsForMemberResult["tickets"] = [];
    for (const r of results) {
      if (!r.ticketId) continue;
      const t = this.getTicket(r.ticketId);
      if (!t) continue;
      tickets.push({
        ticketId: t.id,
        title: t.title,
        status: t.status,
        itemId: t.itemId ?? null,
        dependsOnTicketIds: t.dependsOn,
      });
    }

    return {
      batchId,
      missionId,
      tickets,
    };
  }

  private hasImageAttachmentsForTriggers(
    projectId: string,
    triggerIds: ReadonlyArray<string | null | undefined>,
  ): boolean {
    const clean = Array.from(
      new Set(
        triggerIds
          .map((t) => (typeof t === "string" ? t.trim() : ""))
          .filter(Boolean),
      ),
    );
    if (clean.length === 0) return false;
    try {
      const placeholders = clean.map(() => "?").join(", ");
      const row = this.db
        .prepare(
          `SELECT 1 AS hit FROM dispatch_attachments
           WHERE project_id = ?
             AND is_image = 1
             AND (message_id IN (${placeholders}) OR worker_trigger_id IN (${placeholders}))
           LIMIT 1`,
        )
        .get(projectId, ...clean, ...clean);
      return Boolean(row);
    } catch {
      return false;
    }
  }

  private listTicketTriggerIds(
    ticketId: string,
    originMessageId?: string | null,
    extraTriggerIds?: ReadonlyArray<string | null | undefined>,
  ): string[] {
    const ids = new Set<string>();
    if (originMessageId?.trim()) ids.add(originMessageId.trim());
    for (const extra of extraTriggerIds ?? []) {
      if (extra?.trim()) ids.add(extra.trim());
    }
    try {
      const rows = this.db
        .prepare("SELECT trigger_id FROM scheduling_inputs WHERE ticket_id = ?")
        .all(ticketId) as Array<{ trigger_id: string }>;
      for (const row of rows) {
        if (row.trigger_id?.trim()) ids.add(row.trigger_id.trim());
      }
    } catch {
      // ignore
    }
    return Array.from(ids);
  }

  private getLiveRoutingSettings(): WorkerRoutingSettingsLike {
    if (this.resolveRoutingSettings) {
      return this.resolveRoutingSettings();
    }
    return {
      workerAgent: this.defaultProviderId,
      workerModel: this.defaultModelId ?? "",
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      taskRouting: {},
    };
  }

  getTicket(ticketId: string): SchedulingTicket | null {
    const row = this.db
      .prepare("SELECT * FROM scheduling_tickets WHERE id = ?")
      .get(ticketId) as TicketRow | undefined;
    return row ? mapTicketRow(row) : null;
  }

  listTickets(
    projectId: string,
    options?: { includeArchived?: boolean },
  ): SchedulingTicket[] {
    const sql = options?.includeArchived
      ? "SELECT * FROM scheduling_tickets WHERE project_id = ? ORDER BY created_at ASC, rowid ASC"
      : "SELECT * FROM scheduling_tickets WHERE project_id = ? AND archived_at IS NULL ORDER BY created_at ASC, rowid ASC";
    const rows = this.db.prepare(sql).all(projectId) as TicketRow[];
    return rows.map(mapTicketRow);
  }

  listAllTickets(options?: {
    allowedProjectIds?: Set<string> | null;
    includeArchived?: boolean;
  }): SchedulingTicket[] {
    const baseSql = options?.includeArchived
      ? "SELECT * FROM scheduling_tickets ORDER BY updated_at DESC, created_at DESC"
      : "SELECT * FROM scheduling_tickets WHERE archived_at IS NULL ORDER BY updated_at DESC, created_at DESC";
    const rows = this.db.prepare(baseSql).all() as TicketRow[];
    const mapped = rows.map(mapTicketRow);
    if (!options?.allowedProjectIds) {
      return mapped;
    }
    return mapped.filter((t) => options.allowedProjectIds!.has(t.projectId));
  }

  listTicketsByGlobalCapsule(globalCapsuleMessageId: string): SchedulingTicket[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduling_tickets
         WHERE global_capsule_message_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(globalCapsuleMessageId) as TicketRow[];
    return rows.map(mapTicketRow);
  }

  setTicketGlobalCapsuleId(ticketId: string, globalCapsuleMessageId: string): void {
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET global_capsule_message_id = ?
         WHERE id = ?`,
      )
      .run(globalCapsuleMessageId, ticketId);
  }

  archiveTicket(ticketId: string, reason?: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const activeStatuses: TicketStatus[] = [
      "waiting_deps",
      "queued",
      "running",
      "waiting_human",
      "ready_to_merge",
      "merging",
      "merge_blocked",
    ];
    if (activeStatuses.includes(existing.status)) {
      this.stopTicket(ticketId, reason?.trim() || "archived_by_user");
    }
    const now = Date.now();
    let depActions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET archived_at = COALESCE(archived_at, ?),
               archived_reason = COALESCE(?, archived_reason),
               updated_at = ?
           WHERE id = ?`,
        )
        .run(now, reason?.trim() || null, now, ticketId);
      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        existing.projectId,
        now,
      );
    })();
    this.onTicketChanged?.(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return this.getTicket(ticketId)!;
  }

  restoreTicket(ticketId: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET archived_at = NULL, archived_reason = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, ticketId);
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }

  deleteTicketPermanently(ticketId: string): boolean {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      return false;
    }
    const activeStatuses: TicketStatus[] = [
      "waiting_deps",
      "queued",
      "running",
      "waiting_human",
      "ready_to_merge",
      "merging",
      "merge_blocked",
    ];
    if (activeStatuses.includes(existing.status)) {
      this.stopTicket(ticketId, "deleted_by_user");
    }
    const now = Date.now();
    let deleted = false;
    let depActions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      // 删除前记录所有下游工单，删除后立即评估（绝不静默放行！）
      const downstreamRows = this.db
        .prepare(
          `SELECT DISTINCT d.ticket_id
           FROM scheduling_ticket_dependencies d
           JOIN scheduling_tickets t ON t.id = d.ticket_id
           WHERE d.depends_on_ticket_id = ?
             AND t.archived_at IS NULL
             AND t.ended_at IS NULL
             AND t.status IN ('waiting_deps', 'queued')`,
        )
        .all(ticketId) as Array<{ ticket_id: string }>;
      const info = this.db
        .prepare("DELETE FROM scheduling_tickets WHERE id = ?")
        .run(ticketId);
      deleted = info.changes > 0;
      if (deleted) {
        for (const r of downstreamRows) {
          depActions.push(
            ...evaluateTicketDependencies(
              this.db,
              this.effects,
              r.ticket_id,
              now,
            ),
          );
        }
      }
    })();
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return deleted;
  }

  getAssignment(assignmentId: string): SchedulingAssignment | null {
    const row = this.db
      .prepare("SELECT * FROM scheduling_assignments WHERE id = ?")
      .get(assignmentId) as AssignmentRow | undefined;
    return row ? mapAssignmentRow(row) : null;
  }

  listAssignments(ticketId: string): SchedulingAssignment[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_assignments WHERE ticket_id = ? ORDER BY attempt_no ASC",
      )
      .all(ticketId) as AssignmentRow[];
    return rows.map(mapAssignmentRow);
  }

  listPendingInputs(ticketId: string): SchedulingInput[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduling_inputs
         WHERE ticket_id = ? AND delivered_at IS NULL AND handed_back_at IS NULL
         ORDER BY created_at ASC`,
      )
      .all(ticketId) as InputRow[];
    return rows.map(mapInputRow);
  }

  listInputs(ticketId: string): SchedulingInput[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_inputs WHERE ticket_id = ? ORDER BY created_at ASC",
      )
      .all(ticketId) as InputRow[];
    return rows.map(mapInputRow);
  }

  /** Sub-millisecond deterministic fast-path evaluated before invoking Coordinator LLM. */
  tryDeterministicFastRoute(
    projectId: string,
    rawText: string,
    triggerId: string,
  ): FastRouteResult {
    const text = rawText.trim();
    if (!text) {
      return { handled: false };
    }

    if (/^\/status(?:\s|$)/i.test(text)) {
      const tickets = this.listTickets(projectId);
      const summary =
        tickets.length === 0
          ? "当前项目暂无工单。"
          : tickets
              .map(
                (t) =>
                  `- [${t.id}] (${t.status}) ${t.title}${t.worktreePath ? ` @ ${t.worktreePath}` : ""}`,
              )
              .join("\n");
      return {
        handled: true,
        action: "status",
        ticketIds: tickets.map((t) => t.id),
        summary,
      };
    }

    const stopMatch = /^\/stop(?:\s+([^\s]+))?$/i.exec(text);
    if (stopMatch) {
      const target = stopMatch[1]?.trim();
      const tickets = this.listTickets(projectId).filter(
        (t) => !TERMINAL_TICKET_STATUSES.has(t.status),
      );
      const matched =
        !target || target.toLowerCase() === "all"
          ? tickets
          : tickets.filter((t) => t.id === target);
      if (matched.length === 0) {
        return {
          handled: true,
          action: "stop",
          ticketIds: [],
          summary: target ? `未找到可终止的活动工单 ${target}` : "当前没有活动中的工单",
        };
      }
      const stoppedIds: string[] = [];
      for (const ticket of matched) {
        this.stopTicket(ticket.id, "stopped_by_user");
        stoppedIds.push(ticket.id);
      }
      return {
        handled: true,
        action: "stop",
        ticketIds: stoppedIds,
        summary: `已终止工单：${stoppedIds.join(", ")}`,
      };
    }

    const retryMatch = /^\/retry\s+([^\s]+)$/i.exec(text);
    if (retryMatch) {
      const targetId = retryMatch[1]!.trim();
      const ticket = this.getTicket(targetId);
      if (!ticket || ticket.projectId !== projectId) {
        return {
          handled: true,
          action: "retry",
          ticketIds: [],
          summary: `未找到工单 ${targetId}`,
        };
      }
      this.retryTicket(targetId);
      return {
        handled: true,
        action: "retry",
        ticketIds: [targetId],
        summary: `已重新排队工单 ${targetId}`,
      };
    }

    // If not a slash command and there is unambiguously ONE ticket waiting for human input,
    // route directly as a human reply without waking Coordinator LLM.
    if (!text.startsWith("/")) {
      const waitingTickets = this.db
        .prepare(
          `SELECT * FROM scheduling_tickets
           WHERE project_id = ? AND status = 'waiting_human'
           ORDER BY updated_at DESC`,
        )
        .all(projectId) as TicketRow[];
      if (waitingTickets.length === 1) {
        const target = waitingTickets[0]!;
        this.deliverHumanReply(target.id, triggerId, text);
        return {
          handled: true,
          action: "human_reply",
          ticketIds: [target.id],
          summary: `已将回复直接送达等待中的工单 ${target.id}`,
        };
      }
    }

    return { handled: false };
  }

  /**
   * 工作室通用调度确定性 Fast Path（<1ms 零 LLM 消耗）：
   * 支持跨项目 `/status`、`/stop [ticketId|all]`、`/retry <ticketId>`，以及唯一全局关联工单 `waiting_human` 直达回复。
   */
  tryDeterministicGlobalFastRoute(
    rawText: string,
    triggerId: string,
    allowedProjectIds: Set<string> | null,
    projectNameById: ReadonlyMap<string, string>,
  ): FastRouteResult {
    const text = rawText.trim();
    if (!text) {
      return { handled: false };
    }

    if (/^\/status(?:\s|$)/i.test(text)) {
      const tickets = this.listAllTickets({ allowedProjectIds });
      const active = tickets.filter((t) => !TERMINAL_TICKET_STATUSES.has(t.status));
      const summary =
        tickets.length === 0
          ? "当前全工作室暂无工单。"
          : (active.length > 0 ? active : tickets.slice(0, 12))
              .map((t) => {
                const projName = projectNameById.get(t.projectId) ?? t.projectId;
                return `- [${projName}] [${t.id}] (${t.status}) ${t.title}`;
              })
              .join("\n");
      return {
        handled: true,
        action: "status",
        ticketIds: tickets.map((t) => t.id),
        summary,
      };
    }

    if (/^\/projects(?:\s|$)/i.test(text)) {
      const rows = this.db
        .prepare(
          "SELECT id, name, slug, engine_type, status FROM projects ORDER BY priority DESC, created_at ASC",
        )
        .all() as Array<{
        id: string;
        name: string;
        slug: string;
        engine_type: string;
        status: string;
      }>;
      const visible = rows.filter(
        (p) => !allowedProjectIds || allowedProjectIds.has(p.id),
      );
      const tickets = this.listAllTickets({ allowedProjectIds });
      const activeByProject = new Map<string, number>();
      for (const t of tickets) {
        if (!TERMINAL_TICKET_STATUSES.has(t.status)) {
          activeByProject.set(t.projectId, (activeByProject.get(t.projectId) ?? 0) + 1);
        }
      }
      const summary =
        visible.length === 0
          ? "当前权限内暂无项目。可直接让总控创建新项目。"
          : visible
              .map((p) => {
                const active = activeByProject.get(p.id) ?? 0;
                return `- ${p.name} (${p.slug} | ${p.engine_type} | ${p.status} | 活跃工单 ${active})`;
              })
              .join("\n");
      return {
        handled: true,
        action: "projects",
        ticketIds: [],
        summary,
      };
    }

    const stopMatch = /^\/stop(?:\s+([^\s]+))?$/i.exec(text);
    if (stopMatch) {
      const target = stopMatch[1]?.trim();
      const tickets = this.listAllTickets({ allowedProjectIds }).filter(
        (t) => !TERMINAL_TICKET_STATUSES.has(t.status),
      );
      if (target && target.toLowerCase() !== "all") {
        const direct = this.getTicket(target);
        if (!direct || (allowedProjectIds && !allowedProjectIds.has(direct.projectId))) {
          return {
            handled: true,
            action: "stop",
            ticketIds: [],
            summary: `未找到可终止的权限内活动工单 ${target}`,
          };
        }
      }
      const matched =
        !target || target.toLowerCase() === "all"
          ? tickets
          : tickets.filter((t) => t.id === target);
      if (matched.length === 0) {
        return {
          handled: true,
          action: "stop",
          ticketIds: [],
          summary: target ? `未找到可终止的活动工单 ${target}` : "当前没有活动中的工单",
        };
      }
      const stoppedIds: string[] = [];
      for (const ticket of matched) {
        this.stopTicket(ticket.id, "stopped_by_user");
        stoppedIds.push(ticket.id);
      }
      return {
        handled: true,
        action: "stop",
        ticketIds: stoppedIds,
        summary: `已跨项目终止工单：${stoppedIds.join(", ")}`,
      };
    }

    const retryMatch = /^\/retry\s+([^\s]+)$/i.exec(text);
    if (retryMatch) {
      const targetId = retryMatch[1]!.trim();
      const ticket = this.getTicket(targetId);
      if (
        !ticket ||
        ticket.archivedAt != null ||
        (allowedProjectIds && !allowedProjectIds.has(ticket.projectId))
      ) {
        return {
          handled: true,
          action: "retry",
          ticketIds: [],
          summary: `未找到权限内工单 ${targetId}`,
        };
      }
      this.retryTicket(targetId);
      return {
        handled: true,
        action: "retry",
        ticketIds: [targetId],
        summary: `已重新排队工单 ${targetId}（${projectNameById.get(ticket.projectId) ?? ticket.projectId}）`,
      };
    }

    if (!text.startsWith("/")) {
      const waitingGlobalTickets = this.listAllTickets({ allowedProjectIds }).filter(
        (t) => t.originScope === "studio_global" && t.status === "waiting_human",
      );
      if (waitingGlobalTickets.length === 1) {
        const target = waitingGlobalTickets[0]!;
        this.deliverHumanReply(target.id, triggerId, text);
        return {
          handled: true,
          action: "human_reply",
          ticketIds: [target.id],
          summary: `已将回复直接送达等待中的全局工单 ${target.id}`,
        };
      }
    }

    return { handled: false };
  }

  /**
   * Reads the originating human utterance(s) for a triggerId (supporting both direct user messages
   * and multi-turn coordinator `coord_ask_user` decision-card clarification chains) so verbatim
   * producer quotes are deterministically anchored and exempted from false-positive boundary checks.
   */
  readProducerUtterancesForTrigger(
    projectId: string,
    triggerId: string,
  ): ProducerUtterance[] {
    try {
      const row = this.db
        .prepare(
          `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
           FROM dispatch_messages
           WHERE id = ? AND project_id = ?
           LIMIT 1`,
        )
        .get(triggerId, projectId) as
        | {
            id: string;
            role: string;
            kind: string;
            content_md?: string;
            payload_json?: string;
            decision_choice?: string | null;
            created_at: number;
          }
        | undefined;
      if (!row) return [];

      if (row.role === "user") {
        const text = row.content_md?.trim() ?? "";
        return text
          ? [
              {
                triggerId: row.id,
                source: "user_message",
                text,
                createdAt: row.created_at,
              },
            ]
          : [];
      }

      if (row.kind === "decision_card") {
        const extractDecisionReply = (r: {
          payload_json?: string;
          decision_choice?: string | null;
          content_md?: string;
        }): { replyText: string; questionContext?: string; ticketId?: string } => {
          const payload = parseJsonSafe<Record<string, unknown>>(r.payload_json, {});
          const ticketId =
            typeof payload.ticketId === "string" && payload.ticketId.trim()
              ? payload.ticketId.trim()
              : undefined;
          const resObj =
            payload.resolution && typeof payload.resolution === "object"
              ? (payload.resolution as Record<string, unknown>)
              : null;
          const choice =
            typeof resObj?.choice === "string" ? resObj.choice.trim() : "";
          const freeText =
            typeof resObj?.freeText === "string" ? resObj.freeText.trim() : "";
          const combinedFromPayload =
            choice && freeText
              ? `${choice}（${freeText}）`
              : choice || freeText;
          const replyText =
            r.decision_choice?.trim() || combinedFromPayload || "";
          const questionContext =
            (typeof payload.question === "string" && payload.question.trim()) ||
            r.content_md?.trim() ||
            undefined;
          return {
            replyText,
            ...(questionContext ? { questionContext } : {}),
            ...(ticketId ? { ticketId } : {}),
          };
        };

        const currentReply = extractDecisionReply(row);
        if (!currentReply.replyText) return [];

        const utterances: ProducerUtterance[] = [];
        const latestUser = this.db
          .prepare(
            `SELECT id, content_md, created_at FROM dispatch_messages
             WHERE project_id = ? AND role = 'user' AND created_at <= ?
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(projectId, row.created_at) as
          | { id: string; content_md?: string; created_at: number }
          | undefined;

        if (latestUser?.content_md?.trim()) {
          utterances.push({
            triggerId: latestUser.id,
            source: "user_message",
            text: latestUser.content_md.trim(),
            createdAt: latestUser.created_at,
          });
        }

        const minCreatedAt = latestUser?.created_at ?? 0;
        const intermediateCards = this.db
          .prepare(
            `SELECT id, content_md, payload_json, decision_choice, created_at
             FROM dispatch_messages
             WHERE project_id = ? AND kind = 'decision_card' AND status = 'resolved'
               AND created_at > ? AND created_at < ?
             ORDER BY created_at ASC LIMIT 4`,
          )
          .all(projectId, minCreatedAt, row.created_at) as Array<{
          id: string;
          content_md?: string;
          payload_json?: string;
          decision_choice?: string | null;
          created_at: number;
        }>;
        for (const card of intermediateCards) {
          const parsed = extractDecisionReply(card);
          if (parsed.ticketId || !parsed.replyText) continue;
          utterances.push({
            triggerId: card.id,
            source: "decision_reply",
            text: parsed.replyText,
            ...(parsed.questionContext
              ? { questionContext: parsed.questionContext }
              : {}),
            createdAt: card.created_at,
          });
        }

        utterances.push({
          triggerId: row.id,
          source: "decision_reply",
          text: currentReply.replyText,
          ...(currentReply.questionContext
            ? { questionContext: currentReply.questionContext }
            : {}),
          createdAt: row.created_at,
        });
        return utterances;
      }

      return [];
    } catch {
      return [];
    }
  }

  private resolveProducerUtterances(
    projectId: string,
    triggerId: string,
    options?: {
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
    },
  ): { utterances: ProducerUtterance[]; producerTexts: string[] } {
    const utterances =
      options?.producerUtterances !== undefined
        ? options.producerUtterances
        : options?.producerTexts !== undefined
          ? options.producerTexts
              .map((t) => t.trim())
              .filter(Boolean)
              .map((text) => ({
                triggerId,
                source: "user_message" as const,
                text,
              }))
          : this.readProducerUtterancesForTrigger(projectId, triggerId);
    const mergedTexts = Array.from(
      new Set([
        ...(options?.producerTexts ?? []),
        ...utterances.map((u) => u.text),
      ].map((s) => s.trim()).filter(Boolean)),
    );
    return { utterances, producerTexts: mergedTexts };
  }

  /**
   * Executes each routing decision in its own transaction so an individual invalid/refused item
   * does not roll back valid sibling decisions in the same batch.
   * Supports intra-batch DAG resolution via `localKey` + `dependsOnKeys`, snapshot/drain barriers,
   * dependency intent audit, and static graph validation.
   */
  routeBatch(
    projectId: string,
    decisions: RouteDecisionItem[],
    options?: {
      originScope?: "project" | "studio_global";
      originGlobalMessageId?: string | null;
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
      replyText?: string | null;
      sharedLocalKeyMap?: Map<string, string>;
      missionId?: string | null;
      batchId?: string | null;
      isHumanActor?: boolean;
      skipCoordinatorBoundaryAudit?: boolean;
      skipDependencyIntentAudit?: boolean;
    },
  ): RouteDecisionResult[] {
    const localKeyToTicketId = options?.sharedLocalKeyMap ?? new Map<string, string>();
    const preAllocatedIds = new Map<number, string>();
    const duplicateKeyIndices = new Set<number>();
    let batchAcceptCount = 0;

    // 预扫描同批 accept 项，完成 localKey -> 真实 ticketId 预分配
    const batchAcceptRecords: Array<{ idx: number; item: Extract<RouteDecisionItem, { kind: "accept" }>; ticketId: string; isResearch: boolean }> = [];
    for (let i = 0; i < decisions.length; i++) {
      const item = decisions[i]!;
      if (item.kind !== "accept") continue;
      batchAcceptCount += 1;
      const ticketId = shortId("tkt");
      preAllocatedIds.set(i, ticketId);
      const localKey = item.localKey?.trim();
      if (localKey) {
        if (localKeyToTicketId.has(localKey)) {
          duplicateKeyIndices.add(i);
        } else {
          localKeyToTicketId.set(localKey, ticketId);
        }
      }
      const isResearch = isParallelResearchTicket({
        title: item.title ?? "",
        mandate: item.mandate ?? "",
        roleLabel: item.roleLabel ?? "开发",
        taskType: item.taskType ?? "coding",
      });
      batchAcceptRecords.push({ idx: i, item, ticketId, isResearch });
    }

    const pendingBatchTicketIds = new Set<string>(preAllocatedIds.values());
    const committedBatchTicketIds = new Set<string>();
    const committedBatchEdges = new Map<string, string[]>();
    const batchContext = {
      localKeyToTicketId,
      preAllocatedIds,
      duplicateKeyIndices,
      batchAcceptCount,
      batchAcceptRecords,
      pendingBatchTicketIds,
      committedBatchTicketIds,
      committedBatchEdges,
    };

    return decisions.map((item, idx) => {
      const res = this.routeOne(projectId, item, options, idx, batchContext);
      if (item.kind === "accept" && !res.accepted) {
        const failedId = preAllocatedIds.get(idx);
        if (failedId) {
          pendingBatchTicketIds.delete(failedId);
        }
        const lk = item.localKey?.trim();
        if (lk && localKeyToTicketId.get(lk) === failedId) {
          localKeyToTicketId.delete(lk);
        }
      }
      return res;
    });
  }

  private routeOne(
    projectId: string,
    item: RouteDecisionItem,
    options?: {
      originScope?: "project" | "studio_global";
      originGlobalMessageId?: string | null;
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
      replyText?: string | null;
      missionId?: string | null;
      batchId?: string | null;
      isHumanActor?: boolean;
      skipCoordinatorBoundaryAudit?: boolean;
      skipDependencyIntentAudit?: boolean;
    },
    batchIndex = 0,
    batchCtx?: {
      localKeyToTicketId: Map<string, string>;
      preAllocatedIds: Map<number, string>;
      duplicateKeyIndices: Set<number>;
      batchAcceptCount: number;
      batchAcceptRecords: Array<{ idx: number; item: Extract<RouteDecisionItem, { kind: "accept" }>; ticketId: string; isResearch: boolean }>;
      pendingBatchTicketIds: Set<string>;
      committedBatchTicketIds: Set<string>;
      committedBatchEdges: Map<string, string[]>;
    },
  ): RouteDecisionResult {
    const originScope = options?.originScope ?? "project";
    const originGlobalMessageId = options?.originGlobalMessageId ?? null;
    const isGlobal = originScope === "studio_global";
    const { utterances: producerUtterances, producerTexts } =
      this.resolveProducerUtterances(projectId, item.triggerId, options);
    switch (item.kind) {
      case "accept": {
        if (!item.title?.trim() || !item.mandate?.trim()) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: "accept requires non-empty title and mandate",
          };
        }
        if (batchCtx?.duplicateKeyIndices.has(batchIndex)) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: `DUPLICATE_LOCAL_KEY: localKey '${item.localKey}' 在同一批次中重复`,
          };
        }
        if (!options?.skipCoordinatorBoundaryAudit) {
          const mandateAudit = auditCoordinatorBoundary({
            channel: isGlobal ? "global_coord_route_mandate" : "coord_route_mandate",
            text: item.mandate,
            producerTexts,
          });
          if (!mandateAudit.allowed) {
            return {
              kind: "accept",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: formatCoordinatorBoundaryRejection(mandateAudit),
            };
          }
        }
        const now = Date.now();
        const composed = options?.skipCoordinatorBoundaryAudit
          ? {
              allowed: true as const,
              mandate: item.mandate.trim(),
              producerVerbatim: item.mandate.trim(),
              coordinatorSummary: item.title.trim(),
              metadata: null,
              audit: { issues: [] as Array<{ severity: string; reason: string }> },
            }
          : composeFidelityMandate({
              coordinatorText: item.mandate,
              producerUtterances,
              now,
            });
        if (!composed.allowed) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: composed.rejectionReason,
          };
        }
        const finalMandate = composed.mandate;
        const ticketId = batchCtx?.preAllocatedIds.get(batchIndex) ?? shortId("tkt");
        const assignmentId = shortId("asg");
        const inputId = shortId("inp");
        const roleLabel = item.roleLabel?.trim() || "开发";
        const initialWorkspace = resolveInitialWorkspaceSpec(this.db, projectId, {
          title: item.title.trim(),
          mandate: finalMandate,
          roleLabel,
          taskType: item.taskType ?? "coding",
          workspaceMode: item.workspaceMode,
          requestedWorkspaceMode: item.requestedWorkspaceMode,
          accessMode: item.accessMode,
          fullCheckoutReason: item.fullCheckoutReason,
        });
        const workspaceMode: WorkspaceMode = initialWorkspace.workspaceMode;
        const depSpec: TicketDependencySpec = TicketDependencySpecSchema.parse(
          item.dependencySpec ?? DEFAULT_TICKET_DEPENDENCY_SPEC,
        );

        // 1) 解析显式 dependsOn 与同批 dependsOnKeys
        const explicitDeps = Array.isArray(item.dependsOn)
          ? item.dependsOn.map((d) => d.trim()).filter(Boolean)
          : [];
        const rawDepKeys = Array.isArray(item.dependsOnKeys)
          ? item.dependsOnKeys.map((k) => k.trim()).filter(Boolean)
          : [];
        const resolvedFromKeys: string[] = [];
        for (const key of rawDepKeys) {
          const mappedId = batchCtx?.localKeyToTicketId.get(key);
          if (!mappedId) {
            return {
              kind: "accept",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `DEPENDENCY_KEY_NOT_FOUND: 同批次未找到 localKey '${key}'`,
            };
          }
          resolvedFromKeys.push(mappedId);
        }

        // 2) 若声明了 snapshot_active / drain_writes 屏障，确定性展开活跃写工单（或全部活跃工单）
        const activeSnapshotIds =
          depSpec.barrier !== "none"
            ? findActiveBarrierTargets(
                this.db,
                projectId,
                depSpec.barrierScope,
                new Set([ticketId]),
              )
            : [];
        if (depSpec.barrier !== "none" && batchCtx) {
          for (const sibling of batchCtx.batchAcceptRecords) {
            if (sibling.idx >= batchIndex || sibling.ticketId === ticketId) continue;
            if (!batchCtx.committedBatchTicketIds.has(sibling.ticketId)) continue;
            if (depSpec.barrierScope === "write_tickets" && sibling.isResearch) continue;
            activeSnapshotIds.push(sibling.ticketId);
          }
        }

        const resolvedDependsOn = Array.from(
          new Set([...explicitDeps, ...resolvedFromKeys, ...activeSnapshotIds]),
        );

        const isResearch = isParallelResearchTicket({
          title: item.title.trim(),
          mandate: item.mandate.trim(),
          roleLabel,
          taskType: item.taskType ?? "coding",
        });

        // 3) 确定性依赖意图审计（防止口头承诺等待却漏填 dependsOn / barrier）
        const activeRows = this.db
          .prepare(
            `SELECT id, title, mandate, role_label, task_type
             FROM scheduling_tickets
             WHERE project_id = ?
               AND archived_at IS NULL
               AND ended_at IS NULL
               AND status IN ('waiting_deps','queued','running','waiting_human','ready_to_merge','merging','merge_blocked','blocked')`,
          )
          .all(projectId) as Array<{
          id: string;
          title: string;
          mandate: string;
          role_label: string;
          task_type: string | null;
        }>;
        const activeWritableTickets = activeRows.map((r) => ({
          id: r.id,
          title: r.title,
          isResearch: isParallelResearchTicket({
            title: r.title,
            mandate: r.mandate,
            roleLabel: r.role_label,
            taskType: (r.task_type as SchedulingTaskType | null) ?? "coding",
          }),
        }));

        if (!options?.skipDependencyIntentAudit) {
          const intentAudit = auditDependencyIntent({
            producerTexts,
            title: item.title.trim(),
            mandate: item.mandate.trim(),
            replyText: options?.replyText ?? null,
            resolvedDependsOn,
            barrier: depSpec.barrier,
            explicitNoWait: depSpec.explicitNoWait,
            isParallelResearch: isResearch,
            activeWritableTickets,
            batchAcceptCount: batchCtx?.batchAcceptCount ?? 1,
          });
          if (!intentAudit.allowed) {
            return {
              kind: "accept",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: formatDependencyIntentRejection(intentAudit),
            };
          }
        }

        // 4) 静态图安全校验（自环、存在性、跨项目隔离、DFS 环检测）
        const graphValidation = validateNewDependencyEdges(this.db, {
          projectId,
          ticketId,
          dependsOnIds: resolvedDependsOn,
          pendingBatchTicketIds: batchCtx?.pendingBatchTicketIds,
          pendingBatchEdges: batchCtx?.committedBatchEdges,
        });
        if (!graphValidation.valid) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: graphValidation.reason,
          };
        }

        const dispatchCtx = this.resolveDispatchContext?.();
        const triggerHasImages = this.hasImageAttachmentsForTriggers(projectId, [
          item.triggerId,
        ]);
        const liveRouting = resolveWorkerRouting({
          explicitTaskType: item.taskType,
          explicitActivity: item.activity ?? null,
          explicitDifficulty: item.difficulty ?? null,
          requiredCapabilities: item.requiredCapabilities ?? null,
          hasImages: triggerHasImages,
          roleLabel,
          taskTitle: item.title.trim(),
          goalMd: finalMandate,
          attemptNo: 1,
          explicitProviderId: item.providerId,
          explicitModelId: item.modelId,
          settings: this.getLiveRoutingSettings(),
          providers: dispatchCtx?.providers,
          profilesByProvider: dispatchCtx?.profilesByProvider,
          cooldowns: dispatchCtx?.cooldowns,
        });
        const providerId = liveRouting.providerId;
        const modelId = liveRouting.modelId;
        const modelEffort = item.modelEffort?.trim() || liveRouting.modelEffort || "";
        const taskType: SchedulingTaskType = liveRouting.taskType;
        const activityId = liveRouting.activityId ?? "";
        const taskDifficulty = liveRouting.taskDifficulty ?? "medium";
        const requiredCapabilitiesJson = JSON.stringify(
          liveRouting.requiredCapabilities ?? item.requiredCapabilities ?? [],
        );
        const dispatchDecisionJson = liveRouting.dispatchDecision
          ? JSON.stringify(liveRouting.dispatchDecision)
          : null;
        const modelTier: ModelTier = liveRouting.modelTier;
        const modelSource: ExecutionModelSource = liveRouting.modelSource;
        const fidelityJson = composed.metadata
          ? JSON.stringify(composed.metadata)
          : null;
        const intentLaneJson = item.intentLane ?? null;
        const sprintContractJson = item.sprintContract
          ? JSON.stringify(item.sprintContract)
          : null;
        const explorePlanIdVal = item.explorePlanId ?? null;
        const hookDepthVal = typeof item.hookDepth === "number" ? item.hookDepth : 0;
        const ownerMemberIdVal = item.ownerMemberId ?? null;
        const initiatorMemberIdVal = item.initiatorMemberId ?? ownerMemberIdVal;
        const itemIdVal = item.itemId ?? null;
        const sessionPurposeVal: SessionPurpose = inferSessionPurposeFromDispatch({
          explicitPurpose: item.sessionPurpose,
          isHumanInitiator: options?.isHumanActor === true,
          hasItemId: Boolean(itemIdVal),
          taskType,
          roleLabel,
        });
        const missionIdVal = item.missionId ?? options?.missionId ?? null;
        const batchIdVal = item.batchId ?? options?.batchId ?? null;
        const worktreeGcAfterVal = item.worktreeGcAfter ?? null;
        const hasCustomDepSpec = Boolean(item.dependencySpec);
        const depSpecJson =
          hasCustomDepSpec || depSpec.barrier !== "none"
            ? JSON.stringify(depSpec)
            : null;

        // 判定建单瞬间是否存在未满足前置依赖
        let hasUnmetDep = false;
        for (const depId of resolvedDependsOn) {
          if (
            batchCtx?.pendingBatchTicketIds.has(depId) &&
            !batchCtx.committedBatchTicketIds.has(depId)
          ) {
            hasUnmetDep = true;
            break;
          }
          const depRow = this.db
            .prepare(
              `SELECT id, project_id, title, mandate, role_label, task_type, status, retained_reason,
                      provider_id, model_id, active_assignment_id, archived_at, ended_at,
                      dependency_spec_json, dependency_blocked_json, drain_defer_count
               FROM scheduling_tickets WHERE id = ?`,
            )
            .get(depId) as
            | {
                id: string;
                project_id: string;
                title: string;
                mandate: string;
                role_label: string;
                task_type: string | null;
                status: TicketStatus;
                retained_reason: string | null;
                provider_id: string;
                model_id: string | null;
                active_assignment_id: string | null;
                archived_at: number | null;
                ended_at: number | null;
                dependency_spec_json: string | null;
                dependency_blocked_json: string | null;
                drain_defer_count: number | null;
              }
            | undefined;
          if (!isUpstreamEdgeSatisfied(depSpec.condition, depRow)) {
            hasUnmetDep = true;
            break;
          }
        }
        const initialStatus: TicketStatus = hasUnmetDep ? "waiting_deps" : "queued";
        let postCreateDepActions: DependencyEvalAction[] = [];

        this.db.transaction(() => {
          this.db
            .prepare(
              `INSERT INTO scheduling_tickets (
                 id, project_id, title, mandate, producer_verbatim, coordinator_summary, mandate_fidelity_json,
                 role_label, task_type, activity_id, task_difficulty, required_capabilities_json, dispatch_decision_json,
                 status, workspace_mode, requested_workspace_mode, access_mode, full_checkout_reason,
                 depends_on_json, dependency_spec_json, origin_message_id, origin_scope, origin_global_message_id,
                 active_assignment_id, provider_id, model_id, model_effort,
                 model_tier, model_source,
                 intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
                 owner_member_id, initiator_member_id, session_purpose, item_id, mission_id, batch_id, worktree_gc_after,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              ticketId,
              projectId,
              item.title.trim(),
              finalMandate,
              composed.producerVerbatim,
              composed.coordinatorSummary,
              fidelityJson,
              roleLabel,
              taskType,
              activityId,
              taskDifficulty,
              requiredCapabilitiesJson,
              dispatchDecisionJson,
              initialStatus,
              workspaceMode,
              initialWorkspace.requestedWorkspaceMode,
              initialWorkspace.accessMode,
              initialWorkspace.fullCheckoutReason,
              JSON.stringify(resolvedDependsOn),
              depSpecJson,
              item.triggerId,
              originScope,
              originGlobalMessageId,
              hasUnmetDep ? null : assignmentId,
              providerId,
              modelId,
              modelEffort,
              modelTier,
              modelSource,
              intentLaneJson,
              sprintContractJson,
              explorePlanIdVal,
              hookDepthVal,
              ownerMemberIdVal,
              initiatorMemberIdVal,
              sessionPurposeVal,
              itemIdVal,
              missionIdVal,
              batchIdVal,
              worktreeGcAfterVal,
              now,
              now,
            );

          if (resolvedDependsOn.length > 0) {
            upsertDependencyEdges(
              this.db,
              ticketId,
              resolvedDependsOn,
              depSpec,
              now,
              batchCtx?.pendingBatchTicketIds,
            );
          }

          if (!hasUnmetDep) {
            this.db
              .prepare(
                `INSERT INTO scheduling_assignments (
                   id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
                 ) VALUES (?, ?, 1, 'worker', ?, ?, ?, 'pending', ?)`,
              )
              .run(assignmentId, ticketId, providerId, modelId, modelEffort, now);
          }

          this.db
            .prepare(
              `INSERT INTO scheduling_inputs (
                 id, ticket_id, trigger_id, kind, from_human, text, created_at
               ) VALUES (?, ?, ?, 'origin', 1, ?, ?)`,
            )
            .run(inputId, ticketId, item.triggerId, finalMandate, now);

          if (!hasUnmetDep) {
            this.effects.enqueue("launch_assignment", ticketId, {
              projectId,
              ticketId,
              assignmentId,
              priorityHuman: item.priorityHuman === true,
            });
          } else {
            // 若建单瞬间即指向异常上游，立即触发策略评估（hold_and_ask / fail_fast）
            const alreadyCommittedDeps = resolvedDependsOn.filter(
              (depId) =>
                !batchCtx?.pendingBatchTicketIds.has(depId) ||
                batchCtx.committedBatchTicketIds.has(depId),
            );
            if (alreadyCommittedDeps.length === resolvedDependsOn.length) {
              postCreateDepActions = evaluateTicketDependencies(
                this.db,
                this.effects,
                ticketId,
                now,
              );
            }
          }
          this.onTicketChanged?.(ticketId);
        })();

        if (batchCtx) {
          batchCtx.committedBatchTicketIds.add(ticketId);
          batchCtx.committedBatchEdges.set(ticketId, resolvedDependsOn);
        }
        if (postCreateDepActions.length > 0) {
          this.onDependencyActions?.(postCreateDepActions);
        }

        const warnReasons = composed.audit.issues
          .filter((i) => i.severity === "warn")
          .map((i) => i.reason);

        return {
          kind: "accept",
          triggerId: item.triggerId,
          accepted: true,
          ticketId,
          reason: hasUnmetDep
            ? `Accepted and waiting for ${resolvedDependsOn.length} dependency ticket(s)`
            : "Accepted as new ticket",
          ...(hasUnmetDep ? { waitingDeps: true } : {}),
          ...(warnReasons.length > 0 ? { fidelityWarnings: warnReasons } : {}),
        };
      }

      case "update_deps": {
        if (!item.ticketId?.trim()) {
          return {
            kind: "update_deps",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: "update_deps requires ticketId",
          };
        }
        const target = this.getTicket(item.ticketId);
        if (!target || target.projectId !== projectId) {
          return {
            kind: "update_deps",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: `Ticket '${item.ticketId}' not found`,
          };
        }
        try {
          const updated = this.updateTicketDependencies(target.id, {
            addDependsOn: item.addDependsOn,
            removeDependsOn: item.removeDependsOn,
            detachBarrier: item.detachBarrier,
            barrier: item.barrier,
            barrierScope: item.barrierScope,
            condition: item.condition,
            onFailure: item.onFailure,
            reason: item.reason,
          });
          return {
            kind: "update_deps",
            triggerId: item.triggerId,
            accepted: true,
            ticketId: updated.ticket.id,
            waitingDeps: updated.ticket.status === "waiting_deps",
            reason: `Updated dependencies (${updated.ticket.dependsOn.length} active)`,
          };
        } catch (err) {
          return {
            kind: "update_deps",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: err instanceof Error ? err.message : String(err),
          };
        }
      }

      case "attach": {
        if (!item.ticketId?.trim() || !item.note?.trim()) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: "attach requires ticketId and note",
          };
        }
        const attachAudit = auditCoordinatorBoundary({
          channel: isGlobal ? "global_coord_route_attach" : "coord_route_attach",
          text: item.note,
          producerTexts,
        });
        if (!attachAudit.allowed) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: formatCoordinatorBoundaryRejection(attachAudit),
          };
        }
        const now = Date.now();
        const composedAttach = composeFidelityAttachmentNote({
          coordinatorNote: item.note,
          producerUtterances,
          now,
        });
        if (!composedAttach.allowed) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: composedAttach.rejectionReason,
          };
        }
        const finalNoteText = composedAttach.text;
        const warnReasons = composedAttach.audit.issues
          .filter((i) => i.severity === "warn")
          .map((i) => i.reason);

        return this.db.transaction((): RouteDecisionResult => {
          const ticket = this.getTicket(item.ticketId);
          if (!ticket || ticket.projectId !== projectId) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Ticket '${item.ticketId}' not found`,
            };
          }
          if (NON_ATTACHABLE_STATUSES.has(ticket.status) || ticket.endedAt != null) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Ticket '${ticket.id}' is in status '${ticket.status}' and cannot accept attachments`,
            };
          }
          if (ticket.handedBackTriggers.includes(item.triggerId)) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Trigger '${item.triggerId}' was already handed back by ticket '${ticket.id}'`,
            };
          }

          const inputId = shortId("inp");
          this.db
            .prepare(
              `INSERT INTO scheduling_inputs (
                 id, ticket_id, trigger_id, kind, from_human, text, created_at
               ) VALUES (?, ?, ?, 'attach', 1, ?, ?)`,
            )
            .run(inputId, ticket.id, item.triggerId, finalNoteText, now);

          const nextStatus: TicketStatus =
            ticket.status === "waiting_human" ? "running" : ticket.status;
          this.db
            .prepare(
              `UPDATE scheduling_tickets
               SET status = ?, human_action = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextStatus, now, ticket.id);

          if (ticket.status === "running" || ticket.status === "waiting_human") {
            this.effects.enqueue("deliver_input", ticket.id, {
              projectId: ticket.projectId,
              ticketId: ticket.id,
              inputId,
              priorityHuman: true,
            });
          }

          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: true,
            ticketId: ticket.id,
            reason: `Attached to ticket '${ticket.id}'`,
            ...(warnReasons.length > 0 ? { fidelityWarnings: warnReasons } : {}),
          };
        })();
      }

      case "stop": {
        const ticket = this.getTicket(item.ticketId);
        if (!ticket || ticket.projectId !== projectId) {
          return {
            kind: "stop",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: `Ticket '${item.ticketId}' not found`,
          };
        }
        this.stopTicket(ticket.id, item.reason?.trim() || "stopped_by_coordinator");
        return {
          kind: "stop",
          triggerId: item.triggerId,
          accepted: true,
          ticketId: ticket.id,
          reason: item.reason?.trim() || "Stopped ticket",
        };
      }

      case "ignore": {
        return {
          kind: "ignore",
          triggerId: item.triggerId,
          accepted: true,
          reason: item.reason?.trim() || "Ignored",
        };
      }
    }
  }

  assignWorkspace(
    ticketId: string,
    workspace: {
      workspaceMode?: WorkspaceMode;
      workspaceId?: string | null;
      accessMode?: FileAccessMode | null;
      requestedWorkspaceMode?: WorkspaceModeV2 | null;
      fullCheckoutReason?: string | null;
      worktreePath: string | null;
      branchName: string | null;
      baseGitRef: string | null;
      targetBranch: string | null;
    },
  ): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET workspace_mode = COALESCE(?, workspace_mode),
             workspace_id = COALESCE(?, workspace_id),
             access_mode = COALESCE(?, access_mode),
             requested_workspace_mode = COALESCE(?, requested_workspace_mode),
             full_checkout_reason = COALESCE(?, full_checkout_reason),
             worktree_path = ?,
             branch_name = ?,
             base_git_ref = ?,
             target_branch = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        workspace.workspaceMode ?? null,
        workspace.workspaceId ?? null,
        workspace.accessMode ?? null,
        workspace.requestedWorkspaceMode ?? null,
        workspace.fullCheckoutReason ?? null,
        workspace.worktreePath,
        workspace.branchName,
        workspace.baseGitRef,
        workspace.targetBranch,
        now,
        ticketId,
      );
    this.onTicketChanged?.(ticketId);
  }

  markAssignmentRunning(
    ticketId: string,
    assignmentId: string,
    driverSessionId: string,
  ): boolean {
    const now = Date.now();
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      const asg = this.getAssignment(assignmentId);
      if (
        !ticket ||
        ticket.endedAt != null ||
        ticket.archivedAt != null ||
        (ticket.status !== "queued" && ticket.status !== "running") ||
        ticket.activeAssignmentId !== assignmentId ||
        !asg ||
        asg.ticketId !== ticketId ||
        asg.status === "completed" ||
        asg.status === "stopped" ||
        asg.status === "failed"
      ) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped',
                 ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Aborted stale assignment for terminal/merging ticket')
             WHERE id = ? AND ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, assignmentId, ticketId);
        return false;
      }

      this.db
        .prepare(
          `UPDATE scheduling_assignments
           SET status = 'running', driver_session_id = ?, last_error = NULL,
               started_at = COALESCE(started_at, ?), ended_at = NULL
           WHERE id = ? AND ticket_id = ?`,
        )
        .run(driverSessionId, now, assignmentId, ticketId);

      const ticketRes = this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'running', active_assignment_id = ?, retained_reason = NULL,
               worktree_gc_after = NULL, updated_at = ?
           WHERE id = ? AND ended_at IS NULL AND status IN ('queued', 'running')`,
        )
        .run(assignmentId, now, ticketId);
      if (ticketRes.changes === 0) {
        return false;
      }
      this.onTicketChanged?.(ticketId);
      return true;
    })();
  }

  getLastDriverSessionId(
    ticketId: string,
    providerId?: string | null,
  ): string | null {
    const meta = this.db
      .prepare("SELECT retained_reason FROM scheduling_tickets WHERE id = ? LIMIT 1")
      .get(ticketId) as { retained_reason: string | null } | undefined;
    if (meta?.retained_reason === "reopened_from_merged") {
      return null;
    }
    const prov = providerId?.trim();
    const row = prov
      ? (this.db
          .prepare(
            `SELECT driver_session_id FROM scheduling_assignments
             WHERE ticket_id = ?
               AND provider_id = ?
               AND driver_session_id IS NOT NULL
               AND TRIM(driver_session_id) != ''
             ORDER BY attempt_no DESC, created_at DESC LIMIT 1`,
          )
          .get(ticketId, prov) as { driver_session_id: string } | undefined)
      : (this.db
          .prepare(
            `SELECT driver_session_id FROM scheduling_assignments
             WHERE ticket_id = ?
               AND driver_session_id IS NOT NULL
               AND TRIM(driver_session_id) != ''
             ORDER BY attempt_no DESC, created_at DESC LIMIT 1`,
          )
          .get(ticketId) as { driver_session_id: string } | undefined);
    return row?.driver_session_id ?? null;
  }

  /** 更新工单最近一次结构化调度决策回执 */
  updateTicketDispatchDecision(
    ticketId: string,
    decision: DispatchDecisionRecord | null,
  ): void {
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET dispatch_decision_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(decision ? JSON.stringify(decision) : null, Date.now(), ticketId);
    this.onTicketChanged?.(ticketId);
  }

  /** P1 同 CLI 会话内热切换模型：同步更新工单与当前活跃 Assignment 的 model_id（及可选 model_effort） */
  updateAssignmentModel(
    ticketId: string,
    assignmentId: string,
    modelId: string,
    modelTier?: ModelTier | null,
    modelEffort?: string | null,
  ): void {
    const now = Date.now();
    const shouldUpdateEffort = modelEffort !== undefined;
    const cleanEffort = shouldUpdateEffort ? (modelEffort?.trim() || "") : "";
    this.db.transaction(() => {
      if (shouldUpdateEffort) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments SET model_id = ?, model_effort = ? WHERE id = ?`,
          )
          .run(modelId, cleanEffort, assignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET model_id = ?, model_effort = ?, model_tier = COALESCE(?, model_tier), updated_at = ?
             WHERE id = ?`,
          )
          .run(modelId, cleanEffort, modelTier ?? null, now, ticketId);
      } else {
        this.db
          .prepare(`UPDATE scheduling_assignments SET model_id = ? WHERE id = ?`)
          .run(modelId, assignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET model_id = ?, model_tier = COALESCE(?, model_tier), updated_at = ?
             WHERE id = ?`,
          )
          .run(modelId, modelTier ?? null, now, ticketId);
      }
      this.onTicketChanged?.(ticketId);
    })();
  }

  /** 额度上限 / 阶段交棒 / 人工交接：关闭旧 Assignment 并使用目标 CLI/模型排队启动接力 */
  failoverTicket(
    ticketId: string,
    input: {
      providerId: string;
      modelId: string;
      modelEffort?: string | null;
      modelTier?: ModelTier;
      modelSource?: ExecutionModelSource;
      taskType?: SchedulingTaskType;
      activityId?: DispatchActivityId;
      taskDifficulty?: TaskDifficulty;
      requiredCapabilities?: ModelCapabilityId[];
      dispatchDecision?: DispatchDecisionRecord | null;
      clearDispatchDecision?: boolean;
      reason: string;
      isCrossCliHandoff: boolean;
      handoffInteractionId?: string;
      retainedReason?: string;
      allowFromTerminal?: boolean;
      delayMs?: number;
    },
  ): { ticket: SchedulingTicket; assignmentId: string } {
    let shouldReleaseSlot = false;
    const out = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged") {
        throw new Error(`Ticket '${ticketId}' is already merged`);
      }
      if (ticket.status === "ready_to_merge" || ticket.status === "merging") {
        throw new Error(`Ticket '${ticketId}' is currently merging`);
      }
      if (
        !input.allowFromTerminal &&
        (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null)
      ) {
        throw new Error(`Ticket '${ticketId}' has already ended`);
      }

      const now = Date.now();
      if (ticket.activeAssignmentId) {
        if (ticket.status === "running" || ticket.status === "waiting_human") {
          shouldReleaseSlot = true;
        }
        const activeAsg = this.getAssignment(ticket.activeAssignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted', last_error = ?, ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running')`,
          )
          .run(input.reason.slice(0, 500), now, ticket.activeAssignmentId);
        if (
          (ticket.status === "running" || ticket.status === "waiting_human") &&
          activeAsg?.driverSessionId
        ) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: activeAsg.driverSessionId,
          });
        }
      }

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const nextAttemptNo = maxRow.max_attempt + 1;
      const assignmentId = shortId("asg");

      const cleanEffort = input.modelEffort?.trim() || "";
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          nextAttemptNo,
          input.providerId,
          input.modelId,
          cleanEffort,
          now,
        );

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               provider_id = ?, model_id = ?, model_effort = ?,
               model_tier = COALESCE(?, model_tier),
               model_source = COALESCE(?, model_source),
               task_type = COALESCE(?, task_type),
               activity_id = COALESCE(?, activity_id),
               task_difficulty = COALESCE(?, task_difficulty),
               required_capabilities_json = COALESCE(?, required_capabilities_json),
               dispatch_decision_json = CASE WHEN ? THEN NULL ELSE COALESCE(?, dispatch_decision_json) END,
               error_category = NULL, error_detail_json = NULL, requires_user_action = 0,
               retained_reason = ?,
               worktree_gc_after = NULL,
               ended_at = NULL, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignmentId,
          input.providerId,
          input.modelId,
          cleanEffort,
          input.modelTier ?? null,
          input.modelSource ?? null,
          input.taskType ?? null,
          input.activityId ?? null,
          input.taskDifficulty ?? null,
          input.requiredCapabilities
            ? JSON.stringify(input.requiredCapabilities)
            : null,
          input.clearDispatchDecision ? 1 : 0,
          input.dispatchDecision ? JSON.stringify(input.dispatchDecision) : null,
          input.retainedReason ?? "quota_failover",
          now,
          ticketId,
        );

      this.effects.enqueue(
        "launch_assignment",
        ticketId,
        {
          projectId: ticket.projectId,
          ticketId,
          assignmentId,
          priorityHuman: false,
          isCrossCliHandoff: input.isCrossCliHandoff,
          handoffInteractionId: input.handoffInteractionId ?? null,
        },
        { delayMs: input.delayMs },
      );

      this.onTicketChanged?.(ticketId);
      return {
        ticket: this.getTicket(ticketId)!,
        assignmentId,
      };
    })();

    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    return out;
  }

  /** 合入前异构盲审拦截退修：把结构化审查意见作为 recovery 输入重新排入 Worker 修复 */
  requeueTicketForReviewFix(
    ticketId: string,
    feedbackText: string,
  ): SchedulingTicket {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged" || ticket.status === "stopped") {
        throw new Error(`Ticket '${ticketId}' has already ended`);
      }
      const now = Date.now();
      const inputId = shortId("inp");
      const triggerId = shortId("rev");
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'recovery', 0, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, feedbackText, now);

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          maxRow.max_attempt + 1,
          ticket.providerId,
          ticket.modelId,
          now,
        );

      this.db
        .prepare(
          "DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?",
        )
        .run(ticketId);

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               retained_reason = 'blind_review_fix',
               worktree_gc_after = NULL,
               ended_at = NULL, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(assignmentId, now, ticketId);

      this.effects.enqueue("launch_assignment", ticketId, {
        projectId: ticket.projectId,
        ticketId,
        assignmentId,
        priorityHuman: false,
        isCrossCliHandoff: false,
      });

      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
  }

  markTicketWaitingRecovery(
    ticketId: string,
    retainedReason: string,
    errorMeta?: { category?: SchedulingErrorCategory | null; detail?: unknown },
  ): SchedulingTicket {
    const safeReason = redactSensitiveText(retainedReason).slice(0, 500);
    const safeDetailJson = serializeRedactedErrorDetail(errorMeta?.detail);
    const category = errorMeta?.category ?? null;
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        return ticket;
      }
      const now = Date.now();
      if (ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted',
                 last_error = ?,
                 error_category = COALESCE(?, error_category),
                 error_detail_json = COALESCE(?, error_detail_json),
                 ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running')`,
          )
          .run(safeReason, category, safeDetailJson, now, ticket.activeAssignmentId);
      }
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued',
               retained_reason = ?,
               error_category = COALESCE(?, error_category),
               error_detail_json = COALESCE(?, error_detail_json),
               human_action = NULL,
               worktree_gc_after = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(safeReason, category, safeDetailJson, now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  /** Transitions a ticket immediately to `blocked` / `waiting_auth_recovery`, preserving workspace. */
  markTicketWaitingAuthRecovery(
    ticketId: string,
    input: {
      category: "auth_failed" | "credential_expired";
      summary: string;
      recoveryHint?: string | null;
      detail?: unknown;
    },
  ): SchedulingTicket {
    const safeSummary = redactSensitiveText(input.summary).slice(0, 440);
    const safeHint = input.recoveryHint
      ? redactSensitiveText(input.recoveryHint).slice(0, 400)
      : null;
    const safeDetailJson = serializeRedactedErrorDetail(input.detail);
    const retainedReason = `auth_recovery:${safeSummary}`.slice(0, 500);
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        return ticket;
      }
      const now = Date.now();
      if (ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted',
                 last_error = ?,
                 error_category = ?,
                 error_detail_json = COALESCE(?, error_detail_json),
                 ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running')`,
          )
          .run(safeSummary, input.category, safeDetailJson, now, ticket.activeAssignmentId);
      }
      this.db
        .prepare("DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
        .run(ticketId);
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'blocked',
               execution_phase = 'waiting_auth_recovery',
               error_category = ?,
               error_detail_json = COALESCE(?, error_detail_json),
               requires_user_action = 1,
               retained_reason = ?,
               human_action = ?,
               worktree_gc_after = NULL,
               ended_at = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(input.category, safeDetailJson, retainedReason, safeHint, now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  /** Fast-fails a ticket on non-retryable config/CLI/disk/permission errors with redacted details. */
  markTicketFastFailed(
    ticketId: string,
    input: {
      category: SchedulingErrorCategory;
      summary: string;
      recoveryHint?: string | null;
      detail?: unknown;
      requiresUserAction?: boolean;
    },
  ): SchedulingTicket {
    const safeSummary = redactSensitiveText(input.summary).slice(0, 500);
    const safeHint = input.recoveryHint
      ? redactSensitiveText(input.recoveryHint).slice(0, 400)
      : null;
    const safeDetailJson = serializeRedactedErrorDetail(input.detail);
    const reportJson = JSON.stringify({
      state: "failed",
      summary: safeSummary,
      ...(safeHint ? { humanAction: safeHint } : {}),
    });
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        return ticket;
      }
      const now = Date.now();
      const failedGcAfter = this.computeWorktreeGcAfter(ticket.projectId, "failed", now);
      if (ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'failed',
                 last_error = ?,
                 error_category = ?,
                 error_detail_json = COALESCE(?, error_detail_json),
                 ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running', 'interrupted')`,
          )
          .run(safeSummary, input.category, safeDetailJson, now, ticket.activeAssignmentId);
      }
      this.db
        .prepare("DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
        .run(ticketId);
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'failed',
               execution_phase = 'failed',
               error_category = ?,
               error_detail_json = COALESCE(?, error_detail_json),
               requires_user_action = ?,
               latest_report_json = ?,
               retained_reason = ?,
               human_action = ?,
               worktree_gc_after = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.category,
          safeDetailJson,
          input.requiresUserAction === false ? 0 : 1,
          reportJson,
          `failed:${safeSummary.slice(0, 480)}`,
          safeHint,
          failedGcAfter,
          now,
          ticketId,
        );
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  /** Resumes a ticket in place, preserving ticket ID, work item ID, and existing workspace. */
  resumeTicketFromRecovery(
    ticketId: string,
    opts: {
      mode: "auth_recovered" | "retry_now" | "upgrade_workspace";
      nextExecutionPhase: ExecutionPhase;
      workspacePatch?: {
        workspaceId?: string;
        workspaceMode?: WorkspaceMode;
        worktreePath?: string | null;
        branchName?: string | null;
        baseGitRef?: string | null;
        targetBranch?: string | null;
        accessMode?: FileAccessMode;
        requestedWorkspaceMode?: WorkspaceModeV2;
        fullCheckoutReason?: string | null;
      };
    },
  ): SchedulingTicket {
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (
        ticket.status === "merged" ||
        ticket.status === "merging" ||
        ticket.status === "ready_to_merge"
      ) {
        throw new Error(`Ticket '${ticketId}' is in status '${ticket.status}' and cannot resume`);
      }
      const now = Date.now();
      this.db
        .prepare("DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?")
        .run(ticketId);
      this.db
        .prepare("DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
        .run(ticketId);
      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          maxRow.max_attempt + 1,
          ticket.providerId,
          ticket.modelId,
          ticket.modelEffort ?? "",
          now,
        );
      const wp = opts.workspacePatch;
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued',
               execution_phase = ?,
               active_assignment_id = ?,
               error_category = NULL,
               error_detail_json = NULL,
               requires_user_action = 0,
               retained_reason = NULL,
               human_action = NULL,
               worktree_gc_after = NULL,
               ended_at = NULL,
               workspace_id = COALESCE(?, workspace_id),
               workspace_mode = COALESCE(?, workspace_mode),
               worktree_path = CASE WHEN ? THEN ? ELSE worktree_path END,
               branch_name = CASE WHEN ? THEN ? ELSE branch_name END,
               base_git_ref = COALESCE(?, base_git_ref),
               target_branch = COALESCE(?, target_branch),
               access_mode = COALESCE(?, access_mode),
               requested_workspace_mode = COALESCE(?, requested_workspace_mode),
               full_checkout_reason = COALESCE(?, full_checkout_reason),
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          opts.nextExecutionPhase,
          assignmentId,
          wp?.workspaceId ?? null,
          wp?.workspaceMode ?? null,
          wp && "worktreePath" in wp ? 1 : 0,
          wp?.worktreePath ?? null,
          wp && "branchName" in wp ? 1 : 0,
          wp?.branchName ?? null,
          wp?.baseGitRef ?? null,
          wp?.targetBranch ?? null,
          wp?.accessMode ?? null,
          wp?.requestedWorkspaceMode ?? null,
          wp?.fullCheckoutReason ?? null,
          now,
          ticketId,
        );
      this.effects.enqueue("launch_assignment", ticketId, {
        projectId: ticket.projectId,
        ticketId,
        assignmentId,
        priorityHuman: true,
        recovery: true,
      });
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  markInputsDelivered(ticketId: string, inputIds: string[]): void {
    if (inputIds.length === 0) return;
    const now = Date.now();
    const stmt = this.db.prepare(
      `UPDATE scheduling_inputs
       SET delivered_at = COALESCE(delivered_at, ?)
       WHERE id = ? AND ticket_id = ?`,
    );
    this.db.transaction(() => {
      for (const id of inputIds) {
        stmt.run(now, id, ticketId);
      }
    })();
  }

  markInputsUndelivered(ticketId: string, inputIds: string[]): void {
    if (inputIds.length === 0) return;
    const stmt = this.db.prepare(
      `UPDATE scheduling_inputs
       SET delivered_at = NULL
       WHERE id = ? AND ticket_id = ?`,
    );
    this.db.transaction(() => {
      for (const id of inputIds) {
        stmt.run(id, ticketId);
      }
    })();
  }

  addNote(ticketId: string, text: string): SchedulingInput {
    const clean = text.trim();
    if (!clean) {
      throw new Error("Note text cannot be empty");
    }
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended`);
      }
      const now = Date.now();
      const inputId = shortId("inp");
      const triggerId = `note:${inputId}`;
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'note', 0, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, clean, now);

      if (ticket.status === "running" || ticket.status === "waiting_human") {
        this.effects.enqueue("deliver_input", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          inputId,
          priorityHuman: false,
        });
      }

      const row = this.db
        .prepare("SELECT * FROM scheduling_inputs WHERE id = ?")
        .get(inputId) as InputRow;
      return mapInputRow(row);
    })();
  }

  /** 唤醒非归档终态或无活跃可投递会话的工单：支持 failed / blocked / stopped / merged / merge_blocked，禁止 archived / merging / ready_to_merge。 */
  reopenTicketWithHumanInput(
    ticketId: string,
    triggerId: string,
    guidanceText: string,
    options: { forceEscalateModel?: boolean; priorityHuman?: boolean } = {},
  ): SchedulingTicket {
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.archivedAt != null) {
        throw new Error(`Ticket '${ticketId}' is archived and cannot be reopened`);
      }
      if (ticket.status === "merging" || ticket.status === "ready_to_merge") {
        throw new Error(`Ticket '${ticketId}' is currently merging and cannot be reopened`);
      }
      const reopenFromStatus: TicketStatus = ticket.status;
      const now = Date.now();
      const inputId = shortId("inp");
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'human_reply', 1, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, guidanceText.trim(), now);

      // 清理旧的未执行 merge/deliver/cleanup 效果，避免与重新启动冲突或误删新 Worktree
      this.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('deliver_input', 'merge_ticket', 'launch_assignment', 'cleanup_worktree')`,
        )
        .run(ticketId);

      // 将尚未终结的旧 assignment 标记为 stopped，确保单写者语义
      if (ticket.activeAssignmentId) {
        const activeAsg = this.getAssignment(ticket.activeAssignmentId);
        if (activeAsg && (activeAsg.status === "pending" || activeAsg.status === "running")) {
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'stopped', ended_at = COALESCE(ended_at, ?)
               WHERE id = ?`,
            )
            .run(now, activeAsg.id);
          if (activeAsg.driverSessionId) {
            this.effects.enqueue("stop_session", ticketId, {
              projectId: ticket.projectId,
              ticketId,
              assignmentId: activeAsg.id,
              sessionId: activeAsg.driverSessionId,
            });
          }
        }
      }

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const nextAttemptNo = maxRow.max_attempt + 1;
      const useRouting = ticket.modelSource !== "explicit" || Boolean(options.forceEscalateModel);
      const dispatchCtx = this.resolveDispatchContext?.();
      const reopenHasImages = this.hasImageAttachmentsForTriggers(
        ticket.projectId,
        this.listTicketTriggerIds(ticketId, ticket.originMessageId, [triggerId]),
      );
      const nextRouting = useRouting
        ? resolveWorkerRouting({
            explicitTaskType: ticket.taskType,
            explicitActivity: ticket.activityId ?? null,
            explicitDifficulty: ticket.taskDifficulty ?? null,
            requiredCapabilities: ticket.requiredCapabilities ?? null,
            hasImages: reopenHasImages,
            roleLabel: ticket.roleLabel,
            taskTitle: ticket.title,
            goalMd: ticket.mandate,
            attemptNo: nextAttemptNo,
            currentTier: ticket.modelTier ?? null,
            currentProviderId: ticket.providerId,
            currentModelId: ticket.modelId,
            currentEffort: ticket.modelEffort ?? null,
            explicitProviderId: ticket.modelSource === "explicit" ? ticket.providerId : null,
            explicitModelId: ticket.modelSource === "explicit" ? ticket.modelId : null,
            forceEscalate: options.forceEscalateModel === true,
            settings: this.getLiveRoutingSettings(),
            providers: dispatchCtx?.providers,
            profilesByProvider: dispatchCtx?.profilesByProvider,
            cooldowns: dispatchCtx?.cooldowns,
          })
        : {
            taskType: ticket.taskType ?? ("coding" as SchedulingTaskType),
            activityId: ticket.activityId,
            taskDifficulty: ticket.taskDifficulty,
            requiredCapabilities: ticket.requiredCapabilities,
            dispatchDecision: ticket.dispatchDecision ?? null,
            providerId: ticket.providerId,
            modelId: ticket.modelId,
            modelEffort: ticket.modelEffort ?? null,
            modelTier: ticket.modelTier ?? ("t2" as ModelTier),
            modelSource: ticket.modelSource ?? ("explicit" as ExecutionModelSource),
          };

      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          nextAttemptNo,
          nextRouting.providerId,
          nextRouting.modelId,
          nextRouting.modelEffort ?? "",
          now,
        );

      const nextRetained =
        reopenFromStatus === "merge_blocked"
          ? "merge_conflict_user_resume"
          : reopenFromStatus === "merged"
            ? "reopened_from_merged"
            : null;
      const shouldResetMergedWorkspace = reopenFromStatus === "merged";
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued',
               active_assignment_id = ?,
               provider_id = ?,
               model_id = ?,
               model_effort = ?,
               model_tier = ?,
               model_source = ?,
               task_type = ?,
               dispatch_decision_json = COALESCE(?, dispatch_decision_json),
               retained_reason = ?,
               human_action = NULL,
               merge_commit_sha = NULL,
               worktree_gc_after = NULL,
               ended_at = NULL,
               ${shouldResetMergedWorkspace ? "worktree_path = NULL, branch_name = NULL, base_git_ref = NULL," : ""}
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignmentId,
          nextRouting.providerId,
          nextRouting.modelId,
          nextRouting.modelEffort ?? "",
          nextRouting.modelTier,
          nextRouting.modelSource,
          nextRouting.taskType,
          nextRouting.dispatchDecision
            ? JSON.stringify(nextRouting.dispatchDecision)
            : null,
          nextRetained,
          now,
          ticketId,
        );

      // merge_blocked 保留历史冲突诊断供新 Worker 阅读；其余状态清理旧合并队列行避免 Step A 误判 split-brain
      if (reopenFromStatus === "merge_blocked") {
        this.db
          .prepare(
            `UPDATE scheduling_merge_queue
             SET status = 'queued',
                 integrator_attempts = 0,
                 merged_commit_sha = NULL,
                 merged_at = NULL,
                 last_error = NULL,
                 updated_at = ?
             WHERE ticket_id = ?`,
          )
          .run(now, ticketId);
      } else {
        this.db
          .prepare("DELETE FROM scheduling_merge_queue WHERE ticket_id = ?")
          .run(ticketId);
      }

      this.effects.enqueue("launch_assignment", ticketId, {
        projectId: ticket.projectId,
        ticketId,
        assignmentId,
        priorityHuman: options.priorityHuman !== false,
        reopenFromStatus,
        ...(shouldResetMergedWorkspace ? { skipDriverSessionResume: true } : {}),
      });

      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        ticket.projectId,
        now,
      );
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return updated;
  }

  /** 向后兼容包装：委托至泛化后的 reopenTicketWithHumanInput。 */
  reopenMergeBlockedTicket(
    ticketId: string,
    triggerId: string,
    guidanceText: string,
    options: { forceEscalateModel?: boolean; priorityHuman?: boolean } = {},
  ): SchedulingTicket {
    return this.reopenTicketWithHumanInput(ticketId, triggerId, guidanceText, options);
  }

  deliverHumanReply(
    ticketId: string,
    triggerId: string,
    text: string,
  ): SchedulingTicket {
    const clean = text.trim();
    const res = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.archivedAt != null) {
        throw new Error(`Ticket '${ticketId}' is archived and cannot receive replies`);
      }
      if (ticket.status === "merging" || ticket.status === "ready_to_merge") {
        throw new Error(`Ticket '${ticketId}' is currently merging and cannot receive replies`);
      }

      if (ticket.status === "waiting_deps") {
        const now = Date.now();
        const inputId = shortId("inp");
        this.db
          .prepare(
            `INSERT INTO scheduling_inputs (
               id, ticket_id, trigger_id, kind, from_human, text, created_at
             ) VALUES (?, ?, ?, 'human_reply', 1, ?, ?)`,
          )
          .run(inputId, ticketId, triggerId, clean, now);
        this.db
          .prepare("UPDATE scheduling_tickets SET updated_at = ? WHERE id = ?")
          .run(now, ticketId);
        this.onTicketChanged?.(ticketId);
        return this.getTicket(ticketId)!;
      }

      // 关键修复：终态、merge_blocked、failed/blocked 或 activeAssignment 已终结时，统一委托至 reopenTicketWithHumanInput 唤醒续聊！
      const activeAsg = ticket.activeAssignmentId
        ? this.getAssignment(ticket.activeAssignmentId)
        : null;
      const isAssignmentDead =
        !activeAsg ||
        activeAsg.status === "completed" ||
        activeAsg.status === "failed" ||
        activeAsg.status === "stopped" ||
        activeAsg.status === "interrupted";

      const shouldReopen =
        TERMINAL_TICKET_STATUSES.has(ticket.status) ||
        ticket.endedAt != null ||
        ticket.status === "merge_blocked" ||
        ticket.status === "failed" ||
        ticket.status === "blocked" ||
        isAssignmentDead;

      if (shouldReopen) {
        return this.reopenTicketWithHumanInput(ticketId, triggerId, clean, {
          priorityHuman: true,
        });
      }

      const now = Date.now();
      const inputId = shortId("inp");
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'human_reply', 1, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, clean, now);

      const nextStatus: TicketStatus =
        ticket.status === "waiting_human" ? "running" : ticket.status;
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = ?, human_action = NULL, retained_reason = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextStatus, now, ticketId);

      this.effects.enqueue("deliver_input", ticketId, {
        projectId: ticket.projectId,
        ticketId,
        inputId,
        priorityHuman: true,
      });
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    return res;
  }

  workerReport(ticketId: string, report: TicketReport): SchedulingTicket {
    let shouldReleaseSlot = false;
    let noOpIdempotent = false;
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended; worker reports are disabled`);
      }
      if (
        MERGE_HANDOFF_TICKET_STATUSES.has(ticket.status) &&
        (report.state === "ready" || report.state === "progress")
      ) {
        noOpIdempotent = true;
        return ticket;
      }

      const now = Date.now();
      const reportJson = JSON.stringify(report);
      const hasHumanQuestion = Boolean(report.humanAction && report.humanAction.trim());
      const enqueueStopForActiveAssignment = (delayMs = 150) => {
        if (!ticket.activeAssignmentId) return;
        const asg = this.getAssignment(ticket.activeAssignmentId);
        if (asg?.driverSessionId) {
          this.effects.enqueue(
            "stop_session",
            ticketId,
            {
              projectId: ticket.projectId,
              ticketId,
              assignmentId: asg.id,
              sessionId: asg.driverSessionId,
            },
            { delayMs },
          );
        }
      };

      if (report.state === "progress") {
        const nextStatus: TicketStatus = hasHumanQuestion
          ? "waiting_human"
          : ticket.status === "queued"
            ? "running"
            : ticket.status;
        if (hasHumanQuestion) {
          shouldReleaseSlot = true;
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, latest_report_json = ?, human_action = ?,
                 worktree_gc_after = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextStatus,
            reportJson,
            report.humanAction ?? ticket.humanAction,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "blocked") {
        shouldReleaseSlot = true;
        const safeBlockedSummary = redactSensitiveText(report.summary);
        const nextStatus: TicketStatus = hasHumanQuestion ? "waiting_human" : "blocked";
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, latest_report_json = ?, human_action = ?,
                 retained_reason = ?, worktree_gc_after = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextStatus,
            JSON.stringify({ ...report, summary: safeBlockedSummary }),
            report.humanAction ?? null,
            `blocked:${safeBlockedSummary.slice(0, 120)}`,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "failed") {
        shouldReleaseSlot = true;
        const safeFailSummary = redactSensitiveText(report.summary);
        const failedGcAfter = this.computeWorktreeGcAfter(ticket.projectId, "failed", now);
        if (ticket.activeAssignmentId) {
          enqueueStopForActiveAssignment();
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'failed', last_error = ?, ended_at = ?
               WHERE id = ?`,
            )
            .run(safeFailSummary.slice(0, 500), now, ticket.activeAssignmentId);
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'failed', execution_phase = 'failed',
                 latest_report_json = ?, human_action = ?,
                 retained_reason = ?, worktree_gc_after = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            JSON.stringify({ ...report, summary: safeFailSummary }),
            report.humanAction ?? null,
            `failed:${safeFailSummary.slice(0, 120)}`,
            failedGcAfter,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "dropped") {
        shouldReleaseSlot = true;
        const stoppedGcAfter = this.computeWorktreeGcAfter(ticket.projectId, "stopped", now);
        if (ticket.activeAssignmentId) {
          enqueueStopForActiveAssignment();
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'stopped', ended_at = ?
               WHERE id = ?`,
            )
            .run(now, ticket.activeAssignmentId);
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'stopped', latest_report_json = ?, retained_reason = ?,
                 worktree_gc_after = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, "dropped_by_worker", stoppedGcAfter, now, now, ticketId);
        return this.getTicket(ticketId)!;
      }

      // state === 'ready'
      shouldReleaseSlot = true;
      const isSharedReadOnly =
        (ticket.accessMode === "readonly" ||
          (ticket.requestedWorkspaceMode === "shared_readonly" &&
            ticket.accessMode !== "scoped_write" &&
            ticket.accessMode !== "full_write")) &&
        !ticket.branchName;
      const needsWorktreeMerge =
        !isSharedReadOnly &&
        (ticket.workspaceMode === "isolated_worktree" || Boolean(ticket.branchName));
      const isReadOnlyTask = isSharedReadOnly || isReadOnlyNonCodingTicket(ticket);
      const needsSerialGate =
        !isSharedReadOnly &&
        !needsWorktreeMerge &&
        (ticket.hookDepth ?? 0) < MAX_HOOK_CHAIN_DEPTH &&
        (!isReadOnlyTask || Boolean(this.shouldRunSerialPostReviewOrApproval?.(ticket)));
      const enteringMergeGate = !isSharedReadOnly && (needsWorktreeMerge || needsSerialGate);
      const runtimePolicy = this.resolveProjectRuntimePolicy(ticket.projectId);
      const stopDelayMs =
        enteringMergeGate && !isReadOnlyTask && runtimePolicy.workerReviewGraceMs > 0
          ? runtimePolicy.workerReviewGraceMs
          : 150;
      if (ticket.activeAssignmentId) {
        enqueueStopForActiveAssignment(stopDelayMs);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'completed', ended_at = ?
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }

      if (enteringMergeGate) {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'ready_to_merge', latest_report_json = ?, human_action = NULL,
                 worktree_gc_after = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, now, ticketId);
        this.effects.enqueue("merge_ticket", ticketId, {
          projectId: ticket.projectId,
          ticketId,
        });
      } else {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'merged', execution_phase = 'completed',
                 latest_report_json = ?, human_action = NULL,
                 worktree_gc_after = ?, ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, isSharedReadOnly ? null : now, now, now, ticketId);
      }
      return this.getTicket(ticketId)!;
    })();

    if (noOpIdempotent) {
      return updated;
    }
    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    if (
      report.state === "blocked" ||
      report.state === "failed" ||
      report.state === "dropped" ||
      (report.state === "ready" && updated.status === "merged")
    ) {
      const depActions = this.db.transaction(() =>
        evaluateDependentsOfUpstream(
          this.db,
          this.effects,
          ticketId,
          updated.projectId,
          Date.now(),
        ),
      )();
      if (depActions.length > 0) {
        this.onDependencyActions?.(depActions);
      }
    }
    this.onTicketChanged?.(ticketId);
    return updated;
  }

  workerHandback(
    ticketId: string,
    triggerId: string,
    reason: string,
  ): { queued: boolean } {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended`);
      }
      if (ticket.handedBackTriggers.includes(triggerId)) {
        return { queued: false };
      }

      const now = Date.now();
      const nextHandbacks = [...ticket.handedBackTriggers, triggerId];
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET handed_back_triggers_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(nextHandbacks), now, ticketId);

      const inputRow = this.db
        .prepare(
          `SELECT * FROM scheduling_inputs
           WHERE ticket_id = ? AND trigger_id = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(ticketId, triggerId) as InputRow | undefined;

      if (inputRow) {
        this.db
          .prepare("UPDATE scheduling_inputs SET handed_back_at = ? WHERE id = ?")
          .run(now, inputRow.id);
      }

      const originUtterances = this.readProducerUtterancesForTrigger(
        ticket.projectId,
        triggerId,
      );
      const handbackText =
        formatProducerUtterancesVerbatim(originUtterances) ||
        inputRow?.text ||
        reason.trim();

      this.effects.enqueue(
        "route_turn",
        `${ticket.projectId}:handback:${triggerId}`,
        {
          projectId: ticket.projectId,
          triggerId,
          fromTicketId: ticketId,
          reason: reason.trim(),
          text: handbackText,
          isHandback: true,
        },
      );

      return { queued: true };
    })();
  }

  stopTicket(ticketId: string, reason = "stopped"): SchedulingTicket {
    let activeSessionId: string | null = null;
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      const now = Date.now();
      if (ticket.activeAssignmentId) {
        const asg = this.getAssignment(ticket.activeAssignmentId);
        if (
          asg?.driverSessionId &&
          (asg.status === "running" ||
            ticket.status === "ready_to_merge" ||
            ticket.status === "merging")
        ) {
          activeSessionId = asg.driverSessionId;
        }
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }

      const stoppedGcAfter = this.computeWorktreeGcAfter(ticket.projectId, "stopped", now);
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'stopped', retained_reason = ?, dependency_blocked_json = NULL,
               worktree_gc_after = ?,
               ended_at = COALESCE(ended_at, ?), updated_at = ?
           WHERE id = ?`,
        )
        .run(reason, stoppedGcAfter, now, now, ticketId);

      this.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
        )
        .run(ticketId);

      if (activeSessionId) {
        this.effects.enqueue("stop_session", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          sessionId: activeSessionId,
        });
      }
      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        ticket.projectId,
        now,
      );
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    this.slots.release(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return updated;
  }

  setTicketCapsuleId(ticketId: string, capsuleMessageId: string): void {
    this.db
      .prepare(
        "UPDATE scheduling_tickets SET capsule_message_id = ?, updated_at = ? WHERE id = ?",
      )
      .run(capsuleMessageId, Date.now(), ticketId);
  }

  hibernateWaitingTicket(ticketId: string): { sessionId: string | null } {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket || ticket.status !== "waiting_human") {
        return { sessionId: null };
      }
      const now = Date.now();
      let sessionId: string | null = null;
      if (ticket.activeAssignmentId) {
        const asg = this.getAssignment(ticket.activeAssignmentId);
        sessionId = asg?.driverSessionId ?? null;
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted', last_error = 'Hibernated while waiting for human', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET active_assignment_id = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, ticketId);
      this.onTicketChanged?.(ticketId);
      return { sessionId };
    })();
  }

  abortStalledTicket(
    ticketId: string,
    reason: string,
    now = Date.now(),
  ): SchedulingTicket | null {
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket || ticket.status !== "running" || ticket.endedAt != null) {
        return null;
      }
      const cleanReason = reason.trim().slice(0, 500) || "Silent stall watchdog abort";
      const failedGcAfter = this.computeWorktreeGcAfter(ticket.projectId, "failed", now);
      const reportJson = JSON.stringify({
        state: "failed",
        summary: cleanReason,
      });

      this.db
        .prepare(
          `UPDATE scheduling_assignments
           SET status = 'interrupted', last_error = ?, ended_at = COALESCE(ended_at, ?)
           WHERE ticket_id = ? AND status IN ('pending', 'running')`,
        )
        .run(cleanReason, now, ticketId);

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'failed',
               latest_report_json = ?,
               human_action = NULL,
               retained_reason = ?,
               worktree_gc_after = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          reportJson,
          `failed:watchdog_stall_abort:${cleanReason.slice(0, 120)}`,
          failedGcAfter,
          now,
          ticketId,
        );

      this.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
        )
        .run(ticketId);

      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        ticket.projectId,
        now,
      );
      return this.getTicket(ticketId)!;
    })();

    if (!updated) {
      return null;
    }
    this.slots.release(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    this.onTicketChanged?.(ticketId);
    return updated;
  }

  retryTicket(
    ticketId: string,
    options: { priorityHuman?: boolean; delayMs?: number } = {},
  ): SchedulingTicket {
    let shouldReleaseSlot = false;
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged") {
        throw new Error(`Ticket '${ticketId}' is already merged`);
      }
      if (ticket.status === "ready_to_merge" || ticket.status === "merging") {
        throw new Error(`Ticket '${ticketId}' is currently merging and cannot be retried`);
      }

      const now = Date.now();
      // waiting_deps 工单禁止绕过前置直接起跑，仅重新评估当前依赖
      if (ticket.status === "waiting_deps") {
        depActions = evaluateTicketDependencies(
          this.db,
          this.effects,
          ticketId,
          now,
        );
        this.onTicketChanged?.(ticketId);
        return this.getTicket(ticketId)!;
      }
      // Idempotent guard: already queued -> wake deferred launch_assignment without spawning duplicate assignment
      if (ticket.status === "queued" && ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET retained_reason = NULL, human_action = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, ticketId);
        const woke = this.effects.rescheduleDueNow("launch_assignment", ticketId);
        if (!woke) {
          this.effects.enqueue(
            "launch_assignment",
            ticketId,
            {
              projectId: ticket.projectId,
              ticketId,
              assignmentId: ticket.activeAssignmentId,
              priorityHuman: options.priorityHuman === true,
            },
            { delayMs: options.delayMs },
          );
        }
        this.onTicketChanged?.(ticketId);
        return this.getTicket(ticketId)!;
      }

      // Active running / waiting_human ticket -> cleanly stop old session & release slot before reassigning
      if (
        (ticket.status === "running" || ticket.status === "waiting_human") &&
        ticket.activeAssignmentId
      ) {
        shouldReleaseSlot = true;
        const activeAsg = this.getAssignment(ticket.activeAssignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
        if (activeAsg?.driverSessionId) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: activeAsg.driverSessionId,
          });
        }
      } else {
        this.db
          .prepare("DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?")
          .run(ticketId);
      }

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };

      const nextAttemptNo = maxRow.max_attempt + 1;
      const shouldReResolveRouting = ticket.modelSource !== "explicit";
      const dispatchCtx = this.resolveDispatchContext?.();
      const retryHasImages = this.hasImageAttachmentsForTriggers(
        ticket.projectId,
        this.listTicketTriggerIds(ticketId, ticket.originMessageId),
      );
      const nextRouting = shouldReResolveRouting
        ? resolveWorkerRouting({
            explicitTaskType: ticket.taskType,
            explicitActivity: ticket.activityId ?? null,
            explicitDifficulty: ticket.taskDifficulty ?? null,
            requiredCapabilities: ticket.requiredCapabilities ?? null,
            hasImages: retryHasImages,
            roleLabel: ticket.roleLabel,
            taskTitle: ticket.title,
            goalMd: ticket.mandate,
            attemptNo: nextAttemptNo,
            currentTier: ticket.modelTier ?? null,
            currentProviderId: ticket.providerId,
            currentModelId: ticket.modelId,
            currentEffort: ticket.modelEffort ?? null,
            settings: this.getLiveRoutingSettings(),
            providers: dispatchCtx?.providers,
            profilesByProvider: dispatchCtx?.profilesByProvider,
            cooldowns: dispatchCtx?.cooldowns,
          })
        : {
            taskType: ticket.taskType ?? ("coding" as SchedulingTaskType),
            activityId: ticket.activityId,
            taskDifficulty: ticket.taskDifficulty,
            requiredCapabilities: ticket.requiredCapabilities,
            dispatchDecision: ticket.dispatchDecision ?? null,
            providerId: ticket.providerId,
            modelId: ticket.modelId,
            modelEffort: ticket.modelEffort ?? null,
            modelTier: ticket.modelTier ?? ("t2" as ModelTier),
            modelSource: ticket.modelSource ?? ("explicit" as ExecutionModelSource),
          };

      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, model_effort, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          nextAttemptNo,
          nextRouting.providerId,
          nextRouting.modelId,
          nextRouting.modelEffort ?? "",
          now,
        );

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               provider_id = ?, model_id = ?, model_effort = ?, model_tier = ?, model_source = ?, task_type = ?,
               task_difficulty = COALESCE(?, task_difficulty),
               dispatch_decision_json = COALESCE(?, dispatch_decision_json),
               error_category = NULL, error_detail_json = NULL, requires_user_action = 0,
               retained_reason = NULL, ended_at = NULL, human_action = NULL,
               worktree_gc_after = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignmentId,
          nextRouting.providerId,
          nextRouting.modelId,
          nextRouting.modelEffort ?? "",
          nextRouting.modelTier,
          nextRouting.modelSource,
          nextRouting.taskType,
          nextRouting.taskDifficulty ?? null,
          nextRouting.dispatchDecision
            ? JSON.stringify(nextRouting.dispatchDecision)
            : null,
          now,
          ticketId,
        );

      this.effects.enqueue(
        "launch_assignment",
        ticketId,
        {
          projectId: ticket.projectId,
          ticketId,
          assignmentId,
          priorityHuman: options.priorityHuman === true,
        },
        { delayMs: options.delayMs },
      );

      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        ticket.projectId,
        now,
      );
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return updated;
  }

  markTicketMerged(ticketId: string, mergeCommitSha: string): SchedulingTicket {
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'merged', merge_commit_sha = ?, retained_reason = NULL,
               dependency_blocked_json = NULL, worktree_gc_after = ?,
               ended_at = COALESCE(ended_at, ?), updated_at = ?
           WHERE id = ?`,
        )
        .run(mergeCommitSha, now, now, now, ticketId);

      const strayAssignments = this.db
        .prepare(
          `SELECT id, status, driver_session_id
           FROM scheduling_assignments
           WHERE ticket_id = ? AND status IN ('pending', 'running')`,
        )
        .all(ticketId) as Array<{
          id: string;
          status: string;
          driver_session_id: string | null;
        }>;
      for (const stray of strayAssignments) {
        if (stray.status === "running" && stray.driver_session_id) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: stray.driver_session_id,
          });
        }
      }
      this.db
        .prepare(
          `UPDATE scheduling_assignments
           SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
               last_error = COALESCE(last_error, 'Closed after ticket merged')
           WHERE ticket_id = ? AND status IN ('pending', 'running')`,
        )
        .run(now, ticketId);
      this.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
        )
        .run(ticketId);

      if (ticket.worktreePath || ticket.branchName) {
        this.effects.enqueue("cleanup_worktree", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          worktreePath: ticket.worktreePath,
          branchName: ticket.branchName,
        });
      }
      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        ticket.projectId,
        now,
      );
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    this.slots.release(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return updated;
  }

  markTicketMergeBlocked(ticketId: string, reason: string): SchedulingTicket {
    let depActions: DependencyEvalAction[] = [];
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'merge_blocked', retained_reason = ?,
               worktree_gc_after = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(reason.slice(0, 300), now, ticketId);
      if (ticket) {
        depActions = evaluateDependentsOfUpstream(
          this.db,
          this.effects,
          ticketId,
          ticket.projectId,
          now,
        );
      }
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return updated;
  }

  markTicketMerging(ticketId: string): SchedulingTicket {
    return this.db.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          "UPDATE scheduling_tickets SET status = 'merging', worktree_gc_after = NULL, updated_at = ? WHERE id = ?",
        )
        .run(now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
  }

  markTicketReadyToMerge(ticketId: string): SchedulingTicket {
    return this.db.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          "UPDATE scheduling_tickets SET status = 'ready_to_merge', worktree_gc_after = NULL, updated_at = ? WHERE id = ?",
        )
        .run(now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
  }

  markWorktreeCleaned(ticketId: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET worktree_path = NULL, branch_name = NULL, worktree_gc_after = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, ticketId);
  }

  /** Reconciles split-brain terminal states and interrupted running/queued/merging/human-reply assignments (optionally scoped to a single project for runtime recovery). */
  reconcileInterrupted(options?: {
    projectId?: string;
    excludeTicketIds?: ReadonlySet<string>;
  }): {
    recoveredTickets: number;
    recoveredQueuedTickets: number;
    recoveredMergingTickets: number;
    recoveredWaitingHumanTickets: number;
    recoveredTicketIds: string[];
    reconciledMergedTicketIds: string[];
    reconciledTerminalTicketIds: string[];
    dependencyActions: DependencyEvalAction[];
  } {
    const scopedProjectId = options?.projectId?.trim() || undefined;
    const excludeTicketIds = options?.excludeTicketIds;
    return this.db.transaction(() => {
      const now = Date.now();
      const recoveredTicketIds: string[] = [];
      const recoveredSet = new Set<string>();
      const reconciledMergedTicketIds: string[] = [];
      const reconciledTerminalTicketIds: string[] = [];

      // Step A: Heal split-brain tickets already merged in merge_queue or holding merge_commit_sha + ended_at
      const splitMergedRows = this.db
        .prepare(
          `SELECT t.id, t.project_id, t.merge_commit_sha, t.ended_at,
                  mq.merged_commit_sha AS mq_sha, mq.merged_at AS mq_at
           FROM scheduling_tickets t
           LEFT JOIN scheduling_merge_queue mq ON mq.ticket_id = t.id
           WHERE t.archived_at IS NULL
             ${scopedProjectId ? "AND t.project_id = ?" : ""}
             AND t.status != 'merged'
             AND (
               mq.status = 'merged'
               OR (t.ended_at IS NOT NULL AND t.merge_commit_sha IS NOT NULL AND TRIM(t.merge_commit_sha) != '')
             )`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as Array<{
          id: string;
          project_id: string;
          merge_commit_sha: string | null;
          ended_at: number | null;
          mq_sha: string | null;
          mq_at: number | null;
        }>;
      for (const sm of splitMergedRows) {
        const resolvedSha =
          sm.merge_commit_sha?.trim() || sm.mq_sha?.trim() || "reconciled";
        const resolvedEndedAt = sm.ended_at ?? sm.mq_at ?? now;
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'merged', merge_commit_sha = ?, ended_at = ?,
                 worktree_gc_after = COALESCE(worktree_gc_after, ?),
                 retained_reason = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(resolvedSha, resolvedEndedAt, now, now, sm.id);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Reconciled stale assignment after merge')
             WHERE ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, sm.id);
        this.db
          .prepare(
            `DELETE FROM scheduling_effects
             WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
          )
          .run(sm.id);
        reconciledMergedTicketIds.push(sm.id);
      }

      // Step B: Heal non-merged active-looking tickets that already carry a non-null ended_at
      const splitTerminalRows = this.db
        .prepare(
          `SELECT id, project_id, retained_reason, ended_at
           FROM scheduling_tickets
           WHERE archived_at IS NULL
             ${scopedProjectId ? "AND project_id = ?" : ""}
             AND status IN ('waiting_deps', 'running', 'queued', 'ready_to_merge', 'merging', 'waiting_human')
             AND ended_at IS NOT NULL`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as Array<{
          id: string;
          project_id: string;
          retained_reason: string | null;
          ended_at: number;
        }>;
      for (const st of splitTerminalRows) {
        const nextStatus: TicketStatus = (st.retained_reason ?? "").startsWith("failed:")
          ? "failed"
          : "stopped";
        const gcAfter = this.computeWorktreeGcAfter(st.project_id, nextStatus, now);
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, worktree_gc_after = COALESCE(worktree_gc_after, ?), updated_at = ?
             WHERE id = ?`,
          )
          .run(nextStatus, gcAfter, now, st.id);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Reconciled stale assignment on ended ticket')
             WHERE ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, st.id);
        this.db
          .prepare(
            `DELETE FROM scheduling_effects
             WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
          )
          .run(st.id);
        reconciledTerminalTicketIds.push(st.id);
      }

      // Step C: Requeue genuinely interrupted running tickets
      const activeRows = this.db
        .prepare(
          `SELECT * FROM scheduling_tickets
           WHERE status = 'running' AND ended_at IS NULL AND archived_at IS NULL
             ${scopedProjectId ? "AND project_id = ?" : ""}
           ORDER BY created_at ASC`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as TicketRow[];

      let recoveredTickets = 0;

      for (const row of activeRows) {
        if (excludeTicketIds?.has(row.id)) continue;
        if (row.active_assignment_id) {
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'interrupted', last_error = 'Host restarted while running', ended_at = ?
               WHERE id = ? AND status = 'running'`,
            )
            .run(now, row.active_assignment_id);
        }

        const maxRow = this.db
          .prepare(
            "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
          )
          .get(row.id) as { max_attempt: number };

        const newAssignmentId = shortId("asg");
        this.db
          .prepare(
            `INSERT INTO scheduling_assignments (
               id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
             ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
          )
          .run(
            newAssignmentId,
            row.id,
            maxRow.max_attempt + 1,
            row.provider_id,
            row.model_id,
            now,
          );

        this.db
          .prepare(
            `INSERT INTO scheduling_inputs (
               id, ticket_id, trigger_id, kind, from_human, text, created_at
             ) VALUES (?, ?, ?, 'recovery', 0, ?, ?)`,
          )
          .run(
            shortId("inp"),
            row.id,
            `recovery:${newAssignmentId}`,
            "服务端重启后恢复执行，请检查当前工作区进度并继续完成。",
            now,
          );

        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'queued', active_assignment_id = ?, retained_reason = NULL,
                 worktree_gc_after = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(newAssignmentId, now, row.id);

        this.effects.enqueue("launch_assignment", row.id, {
          projectId: row.project_id,
          ticketId: row.id,
          assignmentId: newAssignmentId,
          recovery: true,
        });

        recoveredTickets += 1;
        recoveredSet.add(row.id);
        recoveredTicketIds.push(row.id);
        this.onTicketChanged?.(row.id);
      }

      // Step D: Heal stranded queued tickets (missing launch_assignment or stale future backoff)
      let recoveredQueuedTickets = 0;
      const queuedRows = this.db
        .prepare(
          `SELECT id, project_id, active_assignment_id, provider_id, model_id
           FROM scheduling_tickets
           WHERE status = 'queued' AND ended_at IS NULL AND archived_at IS NULL
             ${scopedProjectId ? "AND project_id = ?" : ""}
           ORDER BY created_at ASC`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as Array<{
          id: string;
          project_id: string;
          active_assignment_id: string | null;
          provider_id: string;
          model_id: string | null;
        }>;
      for (const qr of queuedRows) {
        if (recoveredSet.has(qr.id) || excludeTicketIds?.has(qr.id)) continue;
        let assignmentId = qr.active_assignment_id;
        const existingAsg = assignmentId
          ? (this.db
              .prepare("SELECT id, status FROM scheduling_assignments WHERE id = ?")
              .get(assignmentId) as { id: string; status: string } | undefined)
          : undefined;
        if (!existingAsg || existingAsg.status !== "pending") {
          const maxRow = this.db
            .prepare(
              "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
            )
            .get(qr.id) as { max_attempt: number };
          assignmentId = shortId("asg");
          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(
              assignmentId,
              qr.id,
              maxRow.max_attempt + 1,
              qr.provider_id,
              qr.model_id,
              now,
            );
          this.db
            .prepare(
              "UPDATE scheduling_tickets SET active_assignment_id = ?, updated_at = ? WHERE id = ?",
            )
            .run(assignmentId, now, qr.id);
        }

        const existingEff = this.db
          .prepare(
            "SELECT due_at FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
          )
          .get(qr.id) as { due_at: number } | undefined;
        if (!existingEff || !existingAsg || existingAsg.status !== "pending") {
          this.effects.enqueue("launch_assignment", qr.id, {
            projectId: qr.project_id,
            ticketId: qr.id,
            assignmentId,
            recovery: true,
          });
          recoveredQueuedTickets += 1;
          recoveredSet.add(qr.id);
          recoveredTicketIds.push(qr.id);
          this.onTicketChanged?.(qr.id);
        } else if (existingEff.due_at > now && existingEff.due_at < EFFECT_DEAD_LETTER_DUE_AT) {
          this.db
            .prepare(
              `UPDATE scheduling_effects
               SET due_at = ?, attempts = 0, last_error = NULL, updated_at = ?
               WHERE kind = 'launch_assignment' AND effect_key = ?`,
            )
            .run(now, now, qr.id);
          recoveredQueuedTickets += 1;
          recoveredSet.add(qr.id);
          recoveredTicketIds.push(qr.id);
        }
      }

      // Step E: Recover interrupted ready_to_merge / merging tickets (skip producer-gated or human-escalated)
      let recoveredMergingTickets = 0;
      const mergeRows = this.db
        .prepare(
          `SELECT id, project_id, status
           FROM scheduling_tickets
           WHERE status IN ('ready_to_merge', 'merging')
             AND ended_at IS NULL
             AND archived_at IS NULL
             ${scopedProjectId ? "AND project_id = ?" : ""}
           ORDER BY updated_at ASC`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as Array<{ id: string; project_id: string; status: TicketStatus }>;
      for (const mr of mergeRows) {
        if (excludeTicketIds?.has(mr.id)) continue;
        const mqRow = this.db
          .prepare(
            "SELECT status, require_approval FROM scheduling_merge_queue WHERE ticket_id = ?",
          )
          .get(mr.id) as { status: string; require_approval: number } | undefined;
        if (
          mqRow &&
          (mqRow.status === "merged" ||
            mqRow.status === "discarded" ||
            mqRow.status === "needs_human" ||
            (mqRow.status === "queued" && mqRow.require_approval === 1))
        ) {
          continue;
        }
        if (mr.status === "merging") {
          this.db
            .prepare(
              "UPDATE scheduling_tickets SET status = 'ready_to_merge', updated_at = ? WHERE id = ?",
            )
            .run(now, mr.id);
        }
        if (
          mqRow &&
          (mqRow.status === "rebasing" ||
            mqRow.status === "gate_checking" ||
            mqRow.status === "integrating")
        ) {
          this.db
            .prepare(
              `UPDATE scheduling_merge_queue
               SET status = 'queued', last_error = NULL, updated_at = ?
               WHERE ticket_id = ?`,
            )
            .run(now, mr.id);
        }
        this.effects.enqueue("merge_ticket", mr.id, {
          projectId: mr.project_id,
          ticketId: mr.id,
        });
        recoveredMergingTickets += 1;
        if (!recoveredSet.has(mr.id)) {
          recoveredSet.add(mr.id);
          recoveredTicketIds.push(mr.id);
        }
        this.onTicketChanged?.(mr.id);
      }

      // Step F: Detach stale active assignments on waiting_human tickets and wake undelivered human replies
      let recoveredWaitingHumanTickets = 0;
      const staleWaitingRows = this.db
        .prepare(
          `SELECT id, project_id, active_assignment_id, provider_id, model_id
           FROM scheduling_tickets
           WHERE status = 'waiting_human' AND archived_at IS NULL
             ${scopedProjectId ? "AND project_id = ?" : ""}`,
        )
        .all(...(scopedProjectId ? [scopedProjectId] : [])) as Array<{
          id: string;
          project_id: string;
          active_assignment_id: string | null;
          provider_id: string;
          model_id: string | null;
        }>;
      for (const wr of staleWaitingRows) {
        if (excludeTicketIds?.has(wr.id)) continue;
        if (wr.active_assignment_id) {
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'interrupted', last_error = 'Detached after host restart', ended_at = COALESCE(ended_at, ?)
               WHERE id = ?`,
            )
            .run(now, wr.active_assignment_id);
          this.db
            .prepare("UPDATE scheduling_tickets SET active_assignment_id = NULL WHERE id = ?")
            .run(wr.id);
        }

        const undeliveredHuman = this.db
          .prepare(
            `SELECT COUNT(*) AS c
             FROM scheduling_inputs
             WHERE ticket_id = ?
               AND from_human = 1
               AND delivered_at IS NULL
               AND handed_back_at IS NULL`,
          )
          .get(wr.id) as { c: number };
        if (undeliveredHuman.c > 0) {
          const maxRow = this.db
            .prepare(
              "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
            )
            .get(wr.id) as { max_attempt: number };
          const newAssignmentId = shortId("asg");
          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(
              newAssignmentId,
              wr.id,
              maxRow.max_attempt + 1,
              wr.provider_id,
              wr.model_id,
              now,
            );
          this.db
            .prepare(
              `UPDATE scheduling_tickets
               SET status = 'queued', active_assignment_id = ?,
                   human_action = NULL, retained_reason = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(newAssignmentId, now, wr.id);
          this.effects.enqueue("launch_assignment", wr.id, {
            projectId: wr.project_id,
            ticketId: wr.id,
            assignmentId: newAssignmentId,
            priorityHuman: true,
            recovery: true,
          });
          recoveredWaitingHumanTickets += 1;
          if (!recoveredSet.has(wr.id)) {
            recoveredSet.add(wr.id);
            recoveredTicketIds.push(wr.id);
          }
          this.onTicketChanged?.(wr.id);
        }
      }

      // Step G: Event-driven re-evaluation of waiting_deps tickets (never stampedes launch_assignment for unmet waiters)
      const dependencyActions = evaluateAllWaitingDeps(
        this.db,
        this.effects,
        scopedProjectId,
        now,
      );

      return {
        recoveredTickets,
        recoveredQueuedTickets,
        recoveredMergingTickets,
        recoveredWaitingHumanTickets,
        recoveredTicketIds,
        reconciledMergedTicketIds,
        reconciledTerminalTicketIds,
        dependencyActions,
      };
    })();
  }

  attachTicketHarnessMetadata(
    ticketId: string,
    meta: {
      intentLane?: IntentLane | null;
      sprintContract?: SprintContract | null;
      explorePlanId?: string | null;
      hookDepth?: number;
    },
  ): SchedulingTicket | null {
    const existing = this.getTicket(ticketId);
    if (!existing) return null;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET intent_lane = ?,
             sprint_contract_json = ?,
             explore_plan_id = ?,
             hook_depth = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        meta.intentLane !== undefined ? meta.intentLane : existing.intentLane ?? null,
        meta.sprintContract !== undefined
          ? meta.sprintContract
            ? JSON.stringify(meta.sprintContract)
            : null
          : existing.sprintContract
            ? JSON.stringify(existing.sprintContract)
            : null,
        meta.explorePlanId !== undefined
          ? meta.explorePlanId
          : existing.explorePlanId ?? null,
        meta.hookDepth !== undefined ? meta.hookDepth : existing.hookDepth ?? 0,
        now,
        ticketId,
      );
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId);
  }

  createExpandedPlanTickets(
    projectId: string,
    plan: ExplorePlan,
    groups: ExpandedTicketGroup[],
    buildContract: (group: ExpandedTicketGroup) => SprintContract,
    resolveTarget?: (
      taskType: SchedulingTaskType,
      roleLabel: string,
      title: string,
      mandate: string,
    ) => {
      providerId: string;
      modelId: string | null;
      modelTier: ModelTier;
      modelSource: ExecutionModelSource;
    },
    options?: {
      workItemId?: string | null;
      itemIdByTaskKey?: ReadonlyMap<string, string>;
      ownerMemberId?: string | null;
      initiatorMemberId?: string | null;
    },
  ): SchedulingTicket[] {
    if (groups.length === 0) return [];
    const createdIds: string[] = [];
    let planWorkItemId: string | null = options?.workItemId ?? null;
    if (!planWorkItemId) {
      try {
        const linkRow = this.db
          .prepare(
            `SELECT l.item_id FROM work_item_links l
             JOIN work_items w ON w.id = l.item_id
             WHERE w.project_id = ? AND l.kind = 'explore_plan' AND l.ref = ?
             LIMIT 1`,
          )
          .get(projectId, plan.id) as { item_id?: string } | undefined;
        planWorkItemId = linkRow?.item_id ?? null;
      } catch {
        // ignore stripped schemas missing work_item_links
      }
    }
    const ticketIdByTaskKey = new Map<string, string>();
    const preAllocated = groups.map((group) => {
      const ticketId = shortId("tkt");
      ticketIdByTaskKey.set(group.primary.key, ticketId);
      for (const sub of group.substeps) {
        ticketIdByTaskKey.set(sub.key, ticketId);
      }
      return { group, ticketId, assignmentId: shortId("asg"), inputId: shortId("inp") };
    });

    const now = Date.now();
    this.db.transaction(() => {
      for (const item of preAllocated) {
        const { group, ticketId, assignmentId, inputId } = item;
        const t = group.primary;
        const dependsOnIds = Array.from(
          new Set(
            group.dependsOnKeys
              .map((k) => ticketIdByTaskKey.get(k))
              .filter((id): id is string => Boolean(id && id !== ticketId)),
          ),
        );
        const substepLines =
          group.substeps.length > 0
            ? [
                "",
                "## 折叠子步骤清单（同工单顺序完成）",
                ...group.substeps.map(
                  (s, idx) =>
                    `${idx + 1}. **${s.title}** (${s.key}): ${s.goal}${s.targetFiles.length > 0 ? ` [文件: ${s.targetFiles.join(", ")}]` : ""}`,
                ),
              ]
            : [];
        const mandate = [
          `[探索方案 ${plan.id} 展开工单 | 目标: ${t.goal}]`,
          ...(t.targetFiles.length > 0 ? [`- 目标文件范围：${t.targetFiles.join(", ")}`] : []),
          ...(t.acceptanceCriteria.length > 0
            ? ["", "## 验收标准", ...t.acceptanceCriteria.map((c) => `- ${c}`)]
            : []),
          ...(t.verificationCommand ? [`- 验证命令：\`${t.verificationCommand}\``] : []),
          ...substepLines,
        ].join("\n");

        const dispatchCtx = this.resolveDispatchContext?.();
        const routing = resolveTarget
          ? resolveTarget(t.taskType, t.roleLabel, t.title, mandate)
          : resolveWorkerRouting({
              explicitTaskType: t.taskType,
              explicitActivity: t.activity ?? null,
              explicitDifficulty: t.difficulty ?? null,
              requiredCapabilities: t.requiredCapabilities ?? null,
              roleLabel: t.roleLabel,
              taskTitle: t.title,
              goalMd: mandate,
              attemptNo: 1,
              settings: this.getLiveRoutingSettings(),
              providers: dispatchCtx?.providers,
              profilesByProvider: dispatchCtx?.profilesByProvider,
              cooldowns: dispatchCtx?.cooldowns,
            });
        const expandedActivityId =
          ("activityId" in routing && routing.activityId
            ? routing.activityId
            : null) ??
          t.activity ??
          classifyDispatchActivity({
            explicitTaskType: t.taskType,
            roleLabel: t.roleLabel,
            title: t.title,
            mandate,
          });
        const expandedDifficulty =
          ("taskDifficulty" in routing && routing.taskDifficulty
            ? routing.taskDifficulty
            : null) ??
          t.difficulty ??
          "medium";
        const expandedReqCapsJson = JSON.stringify(
          ("requiredCapabilities" in routing && routing.requiredCapabilities
            ? routing.requiredCapabilities
            : null) ??
            t.requiredCapabilities ??
            [],
        );
        const expandedDecisionJson =
          "dispatchDecision" in routing && routing.dispatchDecision
            ? JSON.stringify(routing.dispatchDecision)
            : null;
        const sprintContract = buildContract(group);

        const hasDeps = dependsOnIds.length > 0;
        let hasUnmet = false;
        if (hasDeps) {
          for (const depId of dependsOnIds) {
            if (preAllocated.some((p) => p.ticketId === depId)) {
              const depIdx = preAllocated.findIndex((p) => p.ticketId === depId);
              const curIdx = preAllocated.findIndex((p) => p.ticketId === ticketId);
              if (depIdx >= curIdx) {
                hasUnmet = true;
                break;
              }
            }
            const upRow = this.db
              .prepare("SELECT status, archived_at FROM scheduling_tickets WHERE id = ?")
              .get(depId) as { status: string; archived_at: number | null } | undefined;
            if (!upRow || upRow.archived_at != null || upRow.status !== "merged") {
              hasUnmet = true;
              break;
            }
          }
        }
        const initialStatus: TicketStatus = hasUnmet ? "waiting_deps" : "queued";
        const expandedWorkspace = resolveInitialWorkspaceSpec(this.db, projectId, {
          title: t.title,
          mandate,
          roleLabel: t.roleLabel || "开发",
          taskType: t.taskType,
        });
        const boundItemId =
          options?.itemIdByTaskKey?.get(t.key) ?? planWorkItemId ?? null;
        let expandedOwnerId = options?.ownerMemberId ?? null;
        if (!expandedOwnerId && boundItemId) {
          try {
            const wiRow = this.db
              .prepare("SELECT owner_member_id FROM work_items WHERE id = ? LIMIT 1")
              .get(boundItemId) as { owner_member_id?: string | null } | undefined;
            expandedOwnerId = wiRow?.owner_member_id ?? null;
          } catch {
            // ignore stripped schemas
          }
        }
        const expandedInitiatorId = options?.initiatorMemberId ?? expandedOwnerId;
        const expandedPurpose = inferSessionPurposeFromDispatch({
          hasItemId: Boolean(boundItemId),
          taskType: t.taskType,
          roleLabel: t.roleLabel || "开发",
        });

        this.db
          .prepare(
            `INSERT INTO scheduling_tickets (
               id, project_id, item_id, owner_member_id, initiator_member_id, session_purpose,
               title, mandate, producer_verbatim, coordinator_summary,
               role_label, task_type, activity_id, task_difficulty, required_capabilities_json, dispatch_decision_json,
               status, workspace_mode, requested_workspace_mode, access_mode, full_checkout_reason,
               depends_on_json, origin_message_id, origin_scope,
               active_assignment_id, provider_id, model_id,
               model_tier, model_source,
               intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'project', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          )
          .run(
            ticketId,
            projectId,
            boundItemId,
            expandedOwnerId,
            expandedInitiatorId,
            expandedPurpose,
            t.title,
            mandate,
            t.goal,
            plan.summary || t.title,
            t.roleLabel || "开发",
            t.taskType,
            expandedActivityId,
            expandedDifficulty,
            expandedReqCapsJson,
            expandedDecisionJson,
            initialStatus,
            expandedWorkspace.workspaceMode,
            expandedWorkspace.requestedWorkspaceMode,
            expandedWorkspace.accessMode,
            expandedWorkspace.fullCheckoutReason,
            JSON.stringify(dependsOnIds),
            plan.id,
            hasUnmet ? null : assignmentId,
            routing.providerId,
            routing.modelId,
            routing.modelTier,
            routing.modelSource,
            plan.lane,
            JSON.stringify(sprintContract),
            plan.id,
            now,
            now,
          );

        if (boundItemId) {
          try {
            this.db
              .prepare(
                `INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
                 VALUES (?, ?, 'explore_plan', ?, ?, ?)`,
              )
              .run(
                shortId("wil"),
                boundItemId,
                plan.id,
                JSON.stringify({ source: "expand_explore_plan" }),
                now,
              );
            this.db
              .prepare(
                `INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
                 VALUES (?, ?, 'ticket', ?, ?, ?)`,
              )
              .run(
                shortId("wil"),
                boundItemId,
                ticketId,
                JSON.stringify({ source: "expand_explore_plan", explorePlanId: plan.id }),
                now,
              );
          } catch {
            // ignore stripped schemas missing work_item_links
          }
        }

        if (hasDeps) {
          upsertDependencyEdges(
            this.db,
            ticketId,
            dependsOnIds,
            { ...DEFAULT_TICKET_DEPENDENCY_SPEC },
            now,
            new Set(preAllocated.map((p) => p.ticketId)),
          );
        }

        if (!hasUnmet) {
          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, 1, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(assignmentId, ticketId, routing.providerId, routing.modelId, now);
        }

        this.db
          .prepare(
            `INSERT INTO scheduling_inputs (
               id, ticket_id, trigger_id, kind, from_human, text, created_at
             ) VALUES (?, ?, ?, 'origin', 1, ?, ?)`,
          )
          .run(inputId, ticketId, `${plan.id}:${t.key}`, mandate, now);

        if (!hasUnmet) {
          this.effects.enqueue("launch_assignment", ticketId, {
            projectId,
            ticketId,
            assignmentId,
            priorityHuman: false,
          });
        }
        createdIds.push(ticketId);
      }
    })();

    for (const id of createdIds) {
      this.onTicketChanged?.(id);
    }
    return createdIds
      .map((id) => this.getTicket(id))
      .filter((t): t is SchedulingTicket => Boolean(t));
  }

  createHookFollowupTicket(
    projectId: string,
    triggerTicket: SchedulingTicket,
    rule: ProjectHookRule,
    resolveTarget?: (
      taskType: SchedulingTaskType,
      roleLabel: string,
      title: string,
      mandate: string,
    ) => {
      providerId: string;
      modelId: string | null;
      modelTier: ModelTier;
      modelSource: ExecutionModelSource;
    },
  ): SchedulingTicket {
    const ticketId = shortId("tkt");
    const assignmentId = shortId("asg");
    const inputId = shortId("inp");
    const now = Date.now();
    const hookDepth = (triggerTicket.hookDepth ?? 0) + 1;
    const dependsOn =
      rule.action.dependsOnTriggerTicket !== false ? [triggerTicket.id] : [];
    const hookHasUnmet =
      dependsOn.length > 0 && triggerTicket.status !== "merged";
    const hookInitialStatus: TicketStatus = hookHasUnmet
      ? "waiting_deps"
      : "queued";
    const mandate = [
      rule.action.mandate,
      "",
      `[确定性项目钩子触发 | rule=${rule.id} | triggerTicket=${triggerTicket.id}（「${triggerTicket.title}」） | hookDepth=${hookDepth}]`,
    ].join("\n");

    const dispatchCtx = this.resolveDispatchContext?.();
    const routing = resolveTarget
      ? resolveTarget(
          rule.action.taskType,
          rule.action.roleLabel,
          rule.action.title,
          mandate,
        )
      : resolveWorkerRouting({
          explicitTaskType: rule.action.taskType,
          roleLabel: rule.action.roleLabel,
          taskTitle: rule.action.title,
          goalMd: mandate,
          attemptNo: 1,
          settings: this.getLiveRoutingSettings(),
          providers: dispatchCtx?.providers,
          profilesByProvider: dispatchCtx?.profilesByProvider,
          cooldowns: dispatchCtx?.cooldowns,
        });
    const hookActivityId =
      ("activityId" in routing && routing.activityId
        ? routing.activityId
        : null) ??
      classifyDispatchActivity({
        explicitTaskType: rule.action.taskType,
        roleLabel: rule.action.roleLabel,
        title: rule.action.title,
        mandate,
      });
    const hookDifficulty =
      ("taskDifficulty" in routing && routing.taskDifficulty
        ? routing.taskDifficulty
        : null) ?? "medium";
    const hookReqCapsJson = JSON.stringify(
      "requiredCapabilities" in routing && routing.requiredCapabilities
        ? routing.requiredCapabilities
        : [],
    );
    const hookDecisionJson =
      "dispatchDecision" in routing && routing.dispatchDecision
        ? JSON.stringify(routing.dispatchDecision)
        : null;

    const inheritedItemId = triggerTicket.itemId ?? null;
    const inheritedOwnerMemberId = triggerTicket.ownerMemberId ?? null;
    const inheritedMissionId = triggerTicket.missionId ?? null;
    const inheritedInitiatorMemberId =
      triggerTicket.ownerMemberId ?? triggerTicket.initiatorMemberId ?? null;
    const hookSessionPurpose = inferSessionPurposeFromDispatch({
      hasItemId: Boolean(inheritedItemId),
      taskType: rule.action.taskType,
      roleLabel: rule.action.roleLabel,
    });

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, producer_verbatim, coordinator_summary,
             role_label, task_type, activity_id, task_difficulty, required_capabilities_json, dispatch_decision_json,
             status, workspace_mode,
             depends_on_json, origin_message_id, origin_scope,
             active_assignment_id, provider_id, model_id,
             model_tier, model_source,
             intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
             owner_member_id, initiator_member_id, session_purpose, item_id, mission_id,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'serial_shared', ?, ?, ?, ?, ?, ?, ?, ?, 'L1_fast', NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ticketId,
          projectId,
          rule.action.title,
          mandate,
          rule.action.mandate,
          `由钩子 ${rule.name} 自动派发`,
          rule.action.roleLabel,
          rule.action.taskType,
          hookActivityId,
          hookDifficulty,
          hookReqCapsJson,
          hookDecisionJson,
          hookInitialStatus,
          JSON.stringify(dependsOn),
          `hook:${rule.id}:${triggerTicket.id}`,
          triggerTicket.originScope ?? "project",
          hookHasUnmet ? null : assignmentId,
          routing.providerId,
          routing.modelId,
          routing.modelTier,
          routing.modelSource,
          hookDepth,
          inheritedOwnerMemberId,
          inheritedInitiatorMemberId,
          hookSessionPurpose,
          inheritedItemId,
          inheritedMissionId,
          now,
          now,
        );

      if (inheritedItemId) {
        try {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
               VALUES (?, ?, 'ticket', ?, ?, ?)`,
            )
            .run(
              shortId("wil"),
              inheritedItemId,
              ticketId,
              JSON.stringify({ source: "hook_followup", ruleId: rule.id, triggerTicketId: triggerTicket.id }),
              now,
            );
        } catch {
          // ignore stripped schemas missing work_item_links
        }
      }

      if (dependsOn.length > 0) {
        upsertDependencyEdges(
          this.db,
          ticketId,
          dependsOn,
          { ...DEFAULT_TICKET_DEPENDENCY_SPEC },
          now,
        );
      }

      if (!hookHasUnmet) {
        this.db
          .prepare(
            `INSERT INTO scheduling_assignments (
               id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
             ) VALUES (?, ?, 1, 'worker', ?, ?, 'pending', ?)`,
          )
          .run(assignmentId, ticketId, routing.providerId, routing.modelId, now);
      }

      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'origin', 0, ?, ?)`,
        )
        .run(inputId, ticketId, `hook:${rule.id}:${triggerTicket.id}`, mandate, now);

      if (!hookHasUnmet) {
        this.effects.enqueue("launch_assignment", ticketId, {
          projectId,
          ticketId,
          assignmentId,
          priorityHuman: false,
        });
      }
    })();

    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }

  markSerialTicketMerged(ticketId: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    let depActions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'merged', retained_reason = NULL, dependency_blocked_json = NULL,
               worktree_gc_after = ?, ended_at = COALESCE(ended_at, ?), updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, now, ticketId);
      if (!existing.branchName) {
        this.db
          .prepare(
            "DELETE FROM scheduling_merge_queue WHERE ticket_id = ? AND status = 'queued'",
          )
          .run(ticketId);
      }
      depActions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        ticketId,
        existing.projectId,
        now,
      );
    })();
    this.onTicketChanged?.(ticketId);
    if (depActions.length > 0) {
      this.onDependencyActions?.(depActions);
    }
    return this.getTicket(ticketId)!;
  }

  // ===== 任务前置依赖调度 v2 控制面辅助方法 =====

  getTicketDependencyProgress(ticketId: string): TicketDependencyProgress | null {
    return getTicketDependencyProgress(this.db, ticketId);
  }

  computeCriticalPathLaunchScore(ticketId: string, priorityHuman: boolean): number {
    return computeCriticalPathLaunchScore(this.db, ticketId, priorityHuman);
  }

  updateTicketDependencies(
    ticketId: string,
    patch: UpdateTicketDependenciesRequest,
  ): { ticket: SchedulingTicket; actions: DependencyEvalAction[] } {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    if (existing.status !== "waiting_deps" && existing.status !== "queued") {
      throw new Error(
        `Ticket '${ticketId}' is in status '${existing.status}' and dependencies can only be modified while waiting_deps or queued`,
      );
    }
    const now = Date.now();
    const curSpec = existing.dependencySpec ?? { ...DEFAULT_TICKET_DEPENDENCY_SPEC };
    const nextSpec: TicketDependencySpec = TicketDependencySpecSchema.parse({
      ...curSpec,
      ...(patch.barrier !== undefined ? { barrier: patch.barrier } : {}),
      ...(patch.barrierScope !== undefined ? { barrierScope: patch.barrierScope } : {}),
      ...(patch.condition !== undefined ? { condition: patch.condition } : {}),
      ...(patch.onFailure !== undefined ? { onFailure: patch.onFailure } : {}),
      ...(patch.detachBarrier ? { barrier: "none" } : {}),
    });

    const addIds = Array.from(
      new Set((patch.addDependsOn ?? []).map((s) => s.trim()).filter(Boolean)),
    );
    const removeIds = Array.from(
      new Set((patch.removeDependsOn ?? []).map((s) => s.trim()).filter(Boolean)),
    );

    if (addIds.length > 0) {
      const validation = validateNewDependencyEdges(this.db, {
        projectId: existing.projectId,
        ticketId,
        dependsOnIds: addIds,
      });
      if (!validation.valid) {
        throw new Error(validation.reason);
      }
    }

    let actions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      if (removeIds.length > 0) {
        const delStmt = this.db.prepare(
          `DELETE FROM scheduling_ticket_dependencies
           WHERE ticket_id = ? AND depends_on_ticket_id = ?`,
        );
        for (const remId of removeIds) {
          delStmt.run(ticketId, remId);
        }
      }
      if (addIds.length > 0) {
        upsertDependencyEdges(this.db, ticketId, addIds, nextSpec, now);
      }
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET dependency_spec_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(nextSpec), now, ticketId);
      syncDependsOnJsonMirror(this.db, ticketId);
      actions = evaluateTicketDependencies(this.db, this.effects, ticketId, now);
    })();

    this.onTicketChanged?.(ticketId);
    if (actions.length > 0) {
      this.onDependencyActions?.(actions);
    }
    const updated = this.getTicket(ticketId)!;
    return {
      ticket: {
        ...updated,
        dependencyProgress: getTicketDependencyProgress(this.db, ticketId),
      },
      actions,
    };
  }

  skipBlockedDependencies(
    ticketId: string,
    skipTicketIds?: readonly string[],
    opts?: { detachBarrier?: boolean },
  ): { ticket: SchedulingTicket; actions: DependencyEvalAction[] } {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    let actions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      const targetIds =
        skipTicketIds && skipTicketIds.length > 0
          ? Array.from(new Set(skipTicketIds.map((s) => s.trim()).filter(Boolean)))
          : (
              this.db
                .prepare(
                  `SELECT depends_on_ticket_id FROM scheduling_ticket_dependencies
                   WHERE ticket_id = ? AND resolution IN ('pending', 'failed')`,
                )
                .all(ticketId) as Array<{ depends_on_ticket_id: string }>
            ).map((r) => r.depends_on_ticket_id);

      const skipStmt = this.db.prepare(
        `UPDATE scheduling_ticket_dependencies
         SET resolution = 'skipped', satisfied_at = ?, updated_at = ?
         WHERE ticket_id = ? AND depends_on_ticket_id = ?`,
      );
      for (const depId of targetIds) {
        skipStmt.run(now, now, ticketId, depId);
      }

      if (opts?.detachBarrier) {
        const spec = existing.dependencySpec ?? { ...DEFAULT_TICKET_DEPENDENCY_SPEC };
        const nextSpec: TicketDependencySpec = { ...spec, barrier: "none" };
        this.db
          .prepare(
            `UPDATE scheduling_tickets SET dependency_spec_json = ?, updated_at = ? WHERE id = ?`,
          )
          .run(JSON.stringify(nextSpec), now, ticketId);
      }

      this.db
        .prepare(
          `UPDATE scheduling_tickets SET dependency_blocked_json = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(now, ticketId);
      syncDependsOnJsonMirror(this.db, ticketId);
      actions = evaluateTicketDependencies(this.db, this.effects, ticketId, now);
    })();

    this.onTicketChanged?.(ticketId);
    if (actions.length > 0) {
      this.onDependencyActions?.(actions);
    }
    const updated = this.getTicket(ticketId)!;
    return {
      ticket: {
        ...updated,
        dependencyProgress: getTicketDependencyProgress(this.db, ticketId),
      },
      actions,
    };
  }

  forceReleaseDependencies(
    ticketId: string,
    opts?: { skipTicketIds?: readonly string[]; detachBarrier?: boolean },
  ): { ticket: SchedulingTicket; actions: DependencyEvalAction[] } {
    return this.skipBlockedDependencies(ticketId, opts?.skipTicketIds, {
      detachBarrier: opts?.detachBarrier ?? true,
    });
  }

  markDependencyWaitingForFix(ticketId: string): SchedulingTicket | null {
    const existing = this.getTicket(ticketId);
    if (!existing || !existing.dependencyBlocked) {
      return existing;
    }
    const now = Date.now();
    const nextBlocked = {
      ...existing.dependencyBlocked,
      waitingForFix: true,
      updatedAt: now,
    };
    this.db
      .prepare(
        `UPDATE scheduling_tickets SET dependency_blocked_json = ?, updated_at = ? WHERE id = ?`,
      )
      .run(JSON.stringify(nextBlocked), now, ticketId);
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId);
  }

  recheckDependenciesBeforeLaunch(ticketId: string): {
    blocked: boolean;
    actions: DependencyEvalAction[];
  } {
    const ticket = this.getTicket(ticketId);
    if (!ticket) {
      return { blocked: true, actions: [] };
    }
    const edges = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM scheduling_ticket_dependencies
         WHERE ticket_id = ? AND resolution != 'skipped'`,
      )
      .get(ticketId) as { c: number };
    const spec = ticket.dependencySpec;
    if (edges.c === 0 && (!spec || spec.barrier === "none")) {
      return { blocked: false, actions: [] };
    }
    let actions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      actions = evaluateTicketDependencies(
        this.db,
        this.effects,
        ticketId,
        Date.now(),
      );
    })();
    const after = this.getTicket(ticketId);
    const blocked = after?.status !== "queued";
    if (actions.length > 0) {
      this.onDependencyActions?.(actions);
    }
    return { blocked, actions };
  }

  evaluateDependentsOfUpstream(
    upstreamTicketId: string,
    projectId: string,
  ): DependencyEvalAction[] {
    let actions: DependencyEvalAction[] = [];
    this.db.transaction(() => {
      actions = evaluateDependentsOfUpstream(
        this.db,
        this.effects,
        upstreamTicketId,
        projectId,
        Date.now(),
      );
    })();
    if (actions.length > 0) {
      this.onDependencyActions?.(actions);
    }
    return actions;
  }
}
