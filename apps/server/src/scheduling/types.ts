import type {
  DependencyBarrierMode,
  DependencyBarrierScope,
  DependencyCondition,
  DependencyFailurePolicy,
  DispatchActivityId,
  DispatchDecisionRecord,
  ExecutionModelSource,
  ExecutionPhase,
  ExecutionTelemetry,
  FileAccessMode,
  IntentLane,
  MandateFidelityMetadata,
  MergeConflictCategory,
  MergeEscalationDecision,
  MergeResolutionAttemptRecord,
  ModelCapabilityId,
  SchedulingErrorCategory,
  SchedulingTaskType,
  SessionPurpose,
  SprintContract,
  TaskDifficulty,
  TaskReportPayload,
  TicketDependencyBlockedState,
  TicketDependencyProgress,
  TicketDependencySpec,
  WorkspaceModeV2,
} from "@gamestudio/protocol";

export type TicketStatus =
  | "waiting_deps"
  | "queued"
  | "running"
  | "waiting_human"
  | "ready_to_merge"
  | "merging"
  | "merge_blocked"
  | "merged"
  | "blocked"
  | "failed"
  | "stopped";

export type WorkspaceMode = "isolated_worktree" | "serial_shared";

export type AssignmentRole = "worker" | "integrator";

export type AssignmentStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "stopped";

export type InputKind =
  | "origin"
  | "attach"
  | "note"
  | "human_reply"
  | "recovery"
  | "merge_conflict";

export type EffectKind =
  | "route_turn"
  | "route_global_turn"
  | "explore_turn"
  | "launch_assignment"
  | "deliver_input"
  | "merge_ticket"
  | "cleanup_worktree"
  | "stop_session"
  | "bot_turn"
  | "item_checkback"
  | "memory_freshness_sweep"
  | "memory_compaction"
  | "org_automation_tick"
  | "org_external_dispatch";

export type MergeQueueStatus =
  | "queued"
  | "rebasing"
  | "gate_checking"
  | "integrating"
  | "needs_human"
  | "merged"
  | "discarded";

export type MergeTier = "L0" | "L1" | "L2";
export type MergeStrategy = "no_ff" | "squash";

export interface TicketReport {
  state: "progress" | "ready" | "blocked" | "failed" | "dropped";
  summary: string;
  humanAction?: string | null;
  deliverables?: string[];
  verificationEvidence?: string;
  taskReport?: TaskReportPayload;
}

export type WorkerLivePhase =
  | "initializing"
  | "thinking"
  | "tool_running"
  | "responding"
  | "waiting_human";

export interface WorkerLiveActivity {
  phase: WorkerLivePhase;
  currentToolTitle: string | null;
  lastEventAt: number;
  phaseStartedAt: number;
  toolCallCount: number;
  consecutiveFailureStreak: number;
}

export interface TicketRecoveryInfo {
  state: "waiting_network" | "auto_retrying";
  reason: string;
  attempt: number;
  nextRetryAt: number | null;
}

export interface SchedulingTicket {
  id: string;
  projectId: string;
  title: string;
  mandate: string;
  producerVerbatim?: string | null;
  coordinatorSummary?: string | null;
  mandateFidelity?: MandateFidelityMetadata | null;
  roleLabel: string;
  taskType?: SchedulingTaskType;
  activityId?: DispatchActivityId;
  taskDifficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  dispatchDecision?: DispatchDecisionRecord | null;
  status: TicketStatus;
  workspaceMode: WorkspaceMode;
  workspaceId?: string | null;
  accessMode?: FileAccessMode | null;
  requestedWorkspaceMode?: WorkspaceModeV2 | null;
  fullCheckoutReason?: string | null;
  worktreePath: string | null;
  branchName: string | null;
  baseGitRef: string | null;
  targetBranch: string | null;
  mergeCommitSha: string | null;
  retainedReason: string | null;
  dependsOn: string[];
  dependencySpec?: TicketDependencySpec | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
  dependencyProgress?: TicketDependencyProgress | null;
  drainDeferCount?: number;
  originMessageId: string | null;
  ownerMemberId?: string | null;
  initiatorMemberId?: string | null;
  sessionPurpose?: SessionPurpose;
  itemId?: string | null;
  missionId?: string | null;
  batchId?: string | null;
  worktreeGcAfter?: number | null;
  activeAssignmentId: string | null;
  providerId: string;
  modelId: string | null;
  modelEffort?: string | null;
  modelTier?: "t1" | "t2" | "t3";
  modelSource?: ExecutionModelSource;
  latestReport: TicketReport | null;
  humanAction: string | null;
  handedBackTriggers: string[];
  capsuleMessageId?: string | null;
  originScope?: "project" | "studio_global";
  originGlobalMessageId?: string | null;
  globalCapsuleMessageId?: string | null;
  intentLane?: IntentLane | null;
  sprintContract?: SprintContract | null;
  explorePlanId?: string | null;
  hookDepth?: number;
  liveActivity?: WorkerLiveActivity | null;
  recovery?: TicketRecoveryInfo | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorDetail?: Record<string, unknown> | null;
  errorSummary?: string | null;
  requiresUserAction?: boolean;
  executionPhase?: ExecutionPhase | null;
  telemetry?: ExecutionTelemetry | null;
  archivedAt?: number | null;
  archivedReason?: string | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export interface SchedulingAssignment {
  id: string;
  ticketId: string;
  attemptNo: number;
  role: AssignmentRole;
  providerId: string;
  modelId: string | null;
  modelEffort?: string | null;
  driverSessionId: string | null;
  status: AssignmentStatus;
  lastError: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorDetail?: Record<string, unknown> | null;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
}

export interface SchedulingInput {
  id: string;
  ticketId: string;
  triggerId: string;
  kind: InputKind;
  fromHuman: boolean;
  text: string;
  deliveredAt: number | null;
  readAt: number | null;
  handedBackAt: number | null;
  createdAt: number;
}

export interface MergeQueueItem {
  id: string;
  projectId: string;
  ticketId: string;
  status: MergeQueueStatus;
  tier: MergeTier;
  mergeStrategy: MergeStrategy;
  requireApproval: boolean;
  conflictingFiles: string[];
  gateReport: Record<string, unknown> | null;
  integratorAttempts: number;
  mergedCommitSha: string | null;
  branchCommitSha?: string | null;
  lastError: string | null;
  conflictClassification?: MergeConflictCategory | null;
  escalationReason?: MergeEscalationDecision | null;
  resolutionAudit?: MergeResolutionAttemptRecord[];
  createdAt: number;
  updatedAt: number;
  mergedAt: number | null;
}

export type RouteDecisionItem =
  | {
      kind: "accept";
      triggerId: string;
      title: string;
      mandate: string;
      roleLabel?: string;
      taskType?: SchedulingTaskType;
      activity?: DispatchActivityId;
      difficulty?: TaskDifficulty;
      requiredCapabilities?: ModelCapabilityId[];
      workspaceMode?: WorkspaceMode;
      requestedWorkspaceMode?: WorkspaceModeV2 | null;
      accessMode?: FileAccessMode | null;
      fullCheckoutReason?: string | null;
      localKey?: string;
      dependsOn?: string[];
      dependsOnKeys?: string[];
      dependencySpec?: Partial<TicketDependencySpec>;
      providerId?: string;
      modelId?: string | null;
      modelEffort?: string | null;
      priorityHuman?: boolean;
      intentLane?: IntentLane | null;
      sprintContract?: SprintContract | null;
      explorePlanId?: string | null;
      hookDepth?: number;
      ownerMemberId?: string | null;
      initiatorMemberId?: string | null;
      sessionPurpose?: SessionPurpose;
      itemId?: string | null;
      missionId?: string | null;
      batchId?: string | null;
      worktreeGcAfter?: number | null;
    }
  | {
      kind: "update_deps";
      triggerId: string;
      ticketId: string;
      addDependsOn?: string[];
      removeDependsOn?: string[];
      detachBarrier?: boolean;
      barrier?: DependencyBarrierMode;
      barrierScope?: DependencyBarrierScope;
      condition?: DependencyCondition;
      onFailure?: DependencyFailurePolicy;
      reason?: string;
    }
  | {
      kind: "attach";
      triggerId: string;
      ticketId: string;
      note: string;
    }
  | {
      kind: "stop";
      triggerId: string;
      ticketId: string;
      reason?: string;
    }
  | {
      kind: "ignore";
      triggerId: string;
      reason: string;
    };

export interface RouteDecisionResult {
  kind: RouteDecisionItem["kind"];
  triggerId: string;
  accepted: boolean;
  ticketId?: string;
  refusedReason?: string;
  reason?: string;
  fidelityWarnings?: string[];
  waitingDeps?: boolean;
}

export type GlobalRouteDecisionItem =
  | (Extract<RouteDecisionItem, { kind: "accept" }> & { projectId: string })
  | (Extract<RouteDecisionItem, { kind: "update_deps" }> & { projectId: string })
  | (Extract<RouteDecisionItem, { kind: "attach" }> & { projectId: string })
  | (Extract<RouteDecisionItem, { kind: "stop" }> & { projectId: string })
  | (Extract<RouteDecisionItem, { kind: "ignore" }> & { projectId?: string });

export interface GlobalRouteDecisionResult extends RouteDecisionResult {
  projectId?: string;
}

export interface FastRouteResult {
  handled: boolean;
  action?: "stop" | "retry" | "status" | "projects" | "human_reply";
  ticketIds?: string[];
  summary?: string;
}
