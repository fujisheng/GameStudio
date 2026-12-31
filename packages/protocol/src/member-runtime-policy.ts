import { z } from "zod";
import {
  SessionPurposeSchema,
  WorkItemReviewPolicySchema,
} from "./session-lineage.js";
import {
  FileAccessModeSchema,
  FullCheckoutReasonCodeSchema,
  WorkspaceModeV2Schema,
  WorkspacePolicyConfigSchema,
} from "./workspace-policy.js";

/**
 * Pure leaf module defining unified member runtime policy contracts,
 * token economy presets, usage metering schemas, supervisor missions,
 * dynamic groups, resident session / mind checkpoint records, and unified
 * agent / group tool input schemas.
 *
 * Imports ONLY `zod` and pure leaf modules (`./session-lineage.js`, `./workspace-policy.js`)
 * to guarantee zero circular dependencies across `@gamestudio/protocol`.
 */

// ==================== Policy Mode Enums ====================

/** Token economy preset controlling context budgets, warm sessions, and model tier defaults. */
export const TokenEconomyModeSchema = z.enum([
  "balanced",
  "ultra_lean",
  "quality_first",
]);
export type TokenEconomyMode = z.infer<typeof TokenEconomyModeSchema>;

/** Supervisor delegation strategy deciding between direct agent spawning and team/group routing. */
export const DelegationPolicyModeSchema = z.enum([
  "smart",
  "team_first",
  "direct_agents",
]);
export type DelegationPolicyMode = z.infer<typeof DelegationPolicyModeSchema>;

/** Policy governing automatic creation of dynamic project-scoped alignment groups. */
export const AutoGroupPolicyModeSchema = z.enum([
  "allow_project_auto",
  "propose_first",
  "manual_only",
]);
export type AutoGroupPolicyMode = z.infer<typeof AutoGroupPolicyModeSchema>;

/** Cadence at which supervisors are awakened to emit a rollup summary. */
export const SummaryCadenceModeSchema = z.enum([
  "batch_closure",
  "per_ticket",
  "on_demand",
]);
export type SummaryCadenceMode = z.infer<typeof SummaryCadenceModeSchema>;

/** Logical model cost/capability tier used by the unified member runtime. */
export const RuntimeModelTierSchema = z.enum([
  "economy",
  "standard",
  "flagship",
]);
export type RuntimeModelTier = z.infer<typeof RuntimeModelTierSchema>;

/** Canonical default policy modes locked by Owner (Item 92). */
export const DEFAULT_RUNTIME_POLICY_MODES = {
  tokenEconomyMode: "balanced" as TokenEconomyMode,
  delegationMode: "smart" as DelegationPolicyMode,
  autoGroupMode: "allow_project_auto" as AutoGroupPolicyMode,
  summaryCadence: "batch_closure" as SummaryCadenceMode,
} as const;

// ==================== Token Economy Policy & Presets ====================

/** Per-ledger character budgets applied when injecting hashed ledger diffs. */
export const LedgerCharBudgetsSchema = z.object({
  constraints: z.number().int().nonnegative().finite(),
  stateDigest: z.number().int().nonnegative().finite(),
  repoMap: z.number().int().nonnegative().finite(),
});
export type LedgerCharBudgets = z.infer<typeof LedgerCharBudgetsSchema>;

/** Full runtime token, warm-session, resident-brain, and worktree GC policy. */
export const MemberRuntimeTokenPolicySchema = z.object({
  mode: TokenEconomyModeSchema,
  maxGroupMessagesPerDynamicGroup: z.number().int().positive().finite(),
  maxGroupTurnsPerMember: z.number().int().positive().finite(),
  passByReferenceMaxSummaryChars: z.number().int().positive().finite(),
  warmSessionMaxIdleMs: z.number().int().positive().finite(),
  warmSessionRotationTurns: z.number().int().positive().finite(),
  warmSessionPoolMaxEntries: z.number().int().positive().finite(),
  coordinationDefaultTier: RuntimeModelTierSchema,
  complexDecisionTier: RuntimeModelTierSchema,
  simpleSingleAgentSkipLlmSummary: z.boolean(),
  ledgerCharBudgets: LedgerCharBudgetsSchema,
  recentThreadWindowMessages: z.number().int().positive().finite(),
  /** Idle duration (ms) before a member resident brain session hibernates. */
  residentIdleHibernateMs: z.number().int().positive().finite(),
  /** Fraction of context window in (0, 1) triggering a resident mind checkpoint compaction. */
  residentCompactThresholdRatio: z.number().finite().gt(0).lt(1),
  /** Grace period (ms) to keep a finished worker warm for follow-up review or fixes. */
  workerReviewGraceMs: z.number().int().nonnegative().finite(),
  /** Retention window (ms) before garbage-collecting a failed ticket worktree. */
  failedWorktreeRetentionMs: z.number().int().nonnegative().finite(),
});
export type MemberRuntimeTokenPolicy = z.infer<
  typeof MemberRuntimeTokenPolicySchema
>;

/** Authoritative preset table keyed by `TokenEconomyMode`. */
export const TOKEN_ECONOMY_PRESETS: Readonly<
  Record<TokenEconomyMode, MemberRuntimeTokenPolicy>
> = {
  balanced: {
    mode: "balanced",
    maxGroupMessagesPerDynamicGroup: 8,
    maxGroupTurnsPerMember: 2,
    passByReferenceMaxSummaryChars: 300,
    warmSessionMaxIdleMs: 15 * 60_000,
    warmSessionRotationTurns: 10,
    warmSessionPoolMaxEntries: 8,
    coordinationDefaultTier: "economy",
    complexDecisionTier: "standard",
    simpleSingleAgentSkipLlmSummary: true,
    ledgerCharBudgets: {
      constraints: 3000,
      stateDigest: 2000,
      repoMap: 1500,
    },
    recentThreadWindowMessages: 20,
    residentIdleHibernateMs: 60 * 60_000,
    residentCompactThresholdRatio: 0.55,
    workerReviewGraceMs: 5 * 60_000,
    failedWorktreeRetentionMs: 24 * 60 * 60_000,
  },
  ultra_lean: {
    mode: "ultra_lean",
    maxGroupMessagesPerDynamicGroup: 4,
    maxGroupTurnsPerMember: 1,
    passByReferenceMaxSummaryChars: 200,
    warmSessionMaxIdleMs: 10 * 60_000,
    warmSessionRotationTurns: 6,
    warmSessionPoolMaxEntries: 4,
    coordinationDefaultTier: "economy",
    complexDecisionTier: "economy",
    simpleSingleAgentSkipLlmSummary: true,
    ledgerCharBudgets: {
      constraints: 1800,
      stateDigest: 1200,
      repoMap: 800,
    },
    recentThreadWindowMessages: 12,
    residentIdleHibernateMs: 30 * 60_000,
    residentCompactThresholdRatio: 0.45,
    workerReviewGraceMs: 2 * 60_000,
    failedWorktreeRetentionMs: 12 * 60 * 60_000,
  },
  quality_first: {
    mode: "quality_first",
    maxGroupMessagesPerDynamicGroup: 12,
    maxGroupTurnsPerMember: 3,
    passByReferenceMaxSummaryChars: 500,
    warmSessionMaxIdleMs: 30 * 60_000,
    warmSessionRotationTurns: 16,
    warmSessionPoolMaxEntries: 12,
    coordinationDefaultTier: "standard",
    complexDecisionTier: "flagship",
    simpleSingleAgentSkipLlmSummary: false,
    ledgerCharBudgets: {
      constraints: 4500,
      stateDigest: 3000,
      repoMap: 2500,
    },
    recentThreadWindowMessages: 32,
    residentIdleHibernateMs: 120 * 60_000,
    residentCompactThresholdRatio: 0.65,
    workerReviewGraceMs: 10 * 60_000,
    failedWorktreeRetentionMs: 48 * 60 * 60_000,
  },
};

/** Default token economy policy (`balanced`). */
export const DEFAULT_MEMBER_RUNTIME_POLICY: MemberRuntimeTokenPolicy =
  TOKEN_ECONOMY_PRESETS.balanced;

/** Resolves a nullable/optional token economy mode to its immutable preset object. */
export function resolveMemberRuntimePolicy(
  mode?: TokenEconomyMode | null,
): MemberRuntimeTokenPolicy {
  if (mode && mode in TOKEN_ECONOMY_PRESETS) {
    return TOKEN_ECONOMY_PRESETS[mode];
  }
  return DEFAULT_MEMBER_RUNTIME_POLICY;
}

/** Per-project runtime policy overrides mapped to `project_org_configs` (epoch ms timestamps). */
export const ProjectOrgRuntimeConfigSchema = z.object({
  projectId: z.string().min(1),
  tokenEconomyMode: TokenEconomyModeSchema.nullable().default(null),
  delegationMode: DelegationPolicyModeSchema.nullable().default(null),
  autoGroupMode: AutoGroupPolicyModeSchema.nullable().default(null),
  summaryCadence: SummaryCadenceModeSchema.nullable().default(null),
  workspacePolicy: WorkspacePolicyConfigSchema.nullable().optional(),
  updatedAt: z.number().int().nonnegative(),
});
export type ProjectOrgRuntimeConfig = z.infer<
  typeof ProjectOrgRuntimeConfigSchema
>;

/** Partial update schema for `PATCH /api/projects/:projectId/org/runtime-config`. */
export const ProjectOrgRuntimeConfigPatchSchema = z.object({
  tokenEconomyMode: TokenEconomyModeSchema.nullable().optional(),
  delegationMode: DelegationPolicyModeSchema.nullable().optional(),
  autoGroupMode: AutoGroupPolicyModeSchema.nullable().optional(),
  summaryCadence: SummaryCadenceModeSchema.nullable().optional(),
  workspacePolicy: WorkspacePolicyConfigSchema.nullable().optional(),
});
export type ProjectOrgRuntimeConfigPatch = z.infer<
  typeof ProjectOrgRuntimeConfigPatchSchema
>;

// ==================== Usage Metering ====================

/** Indicates whether token/cost metrics came from provider billing telemetry or local estimation. */
export const MemberUsageSourceSchema = z.enum([
  "provider_actual",
  "estimated",
]);
export type MemberUsageSource = z.infer<typeof MemberUsageSourceSchema>;

/** Normalized non-negative usage metrics emitted per member turn. */
export const MemberUsageMetricsSchema = z.object({
  inputTokens: z.number().int().nonnegative().finite().default(0),
  cachedInputTokens: z.number().int().nonnegative().finite().default(0),
  outputTokens: z.number().int().nonnegative().finite().default(0),
  totalTokens: z.number().int().nonnegative().finite().default(0),
  costUsd: z.number().nonnegative().finite().default(0),
  usageSource: MemberUsageSourceSchema.default("estimated"),
  modelTier: RuntimeModelTierSchema.optional(),
});
export type MemberUsageMetrics = z.infer<typeof MemberUsageMetricsSchema>;

// ==================== Root Missions & Dynamic Groups ====================

/** Scope kind for a supervisor mission row (`project` or studio-wide `global`). */
export const SupervisorMissionScopeKindSchema = z.enum(["project", "global"]);
export type SupervisorMissionScopeKind = z.infer<
  typeof SupervisorMissionScopeKindSchema
>;

/** Lifecycle status of a root supervisor mission. */
export const SupervisorMissionStatusSchema = z.enum([
  "open",
  "in_progress",
  "awaiting_summary",
  "completed",
  "blocked",
  "canceled",
]);
export type SupervisorMissionStatus = z.infer<
  typeof SupervisorMissionStatusSchema
>;

/** Root mission record matching SQLite table `supervisor_missions` (epoch ms timestamps). */
export const SupervisorMissionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().default(null),
  scopeKind: SupervisorMissionScopeKindSchema.default("project"),
  originThreadId: z.string().nullable().default(null),
  originMessageId: z.string().nullable().default(null),
  ownerMemberId: z.string().min(1),
  requestedByUserId: z.string().nullable().default(null),
  title: z.string().min(1),
  originalRequestText: z.string().default(""),
  status: SupervisorMissionStatusSchema.default("open"),
  delegationMode: DelegationPolicyModeSchema.default("smart"),
  summaryCadence: SummaryCadenceModeSchema.default("batch_closure"),
  tokenEconomyMode: TokenEconomyModeSchema.default("balanced"),
  summaryEmittedAt: z.number().int().nonnegative().nullable().default(null),
  summaryMessageId: z.string().nullable().default(null),
  totalCoordTokens: z.number().int().nonnegative().finite().default(0),
  totalWorkerTokens: z.number().int().nonnegative().finite().default(0),
  totalCachedTokens: z.number().int().nonnegative().finite().default(0),
  totalCostUsd: z.number().nonnegative().finite().default(0),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().nullable().default(null),
});
export type SupervisorMission = z.infer<typeof SupervisorMissionSchema>;

/** Lifecycle status of an auto-created or manual dynamic alignment group thread. */
export const DynamicGroupStatusSchema = z.enum([
  "active",
  "concluded",
  "archived",
]);
export type DynamicGroupStatus = z.infer<typeof DynamicGroupStatusSchema>;

/** Dynamic group metadata persisted on `org_threads` (epoch ms timestamps). */
export const DynamicGroupMetaSchema = z.object({
  isDynamicGroup: z.boolean().default(false),
  groupMaxMessages: z.number().int().positive().nullable().default(null),
  groupMaxTurnsPerMember: z.number().int().positive().nullable().default(null),
  groupStatus: DynamicGroupStatusSchema.default("active"),
  missionId: z.string().nullable().default(null),
  concludedAt: z.number().int().nonnegative().nullable().default(null),
});
export type DynamicGroupMeta = z.infer<typeof DynamicGroupMetaSchema>;

// ==================== Resident Brain Sessions & Mind Checkpoints ====================

/** Status of a member's single resident brain session in a project. */
export const MemberResidentSessionStatusSchema = z.enum([
  "active",
  "hibernated",
  "rotating",
]);
export type MemberResidentSessionStatus = z.infer<
  typeof MemberResidentSessionStatusSchema
>;

/** Persistent resident brain session matching `member_resident_sessions` (epoch ms timestamps). */
export const MemberResidentSessionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  providerId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  driverSessionId: z.string().nullable().default(null),
  status: MemberResidentSessionStatusSchema.default("active"),
  lastEventCursor: z.string().nullable().default(null),
  lastLedgerHash: z.string().nullable().default(null),
  turnCount: z.number().int().nonnegative().finite().default(0),
  approxContextTokens: z.number().int().nonnegative().finite().default(0),
  latestCheckpointId: z.string().nullable().default(null),
  lastActiveAt: z.number().int().nonnegative(),
  hibernatedAt: z.number().int().nonnegative().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type MemberResidentSession = z.infer<typeof MemberResidentSessionSchema>;

/** Compacted mind checkpoint snapshot matching `member_mind_checkpoints` (epoch ms timestamps). */
export const MemberMindCheckpointSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  residentSessionId: z.string().min(1),
  checkpointSeq: z.number().int().positive().finite(),
  summaryMd: z.string(),
  coveredUntilCursor: z.string().nullable().default(null),
  ledgerHash: z.string().nullable().default(null),
  approxTokens: z.number().int().nonnegative().finite().default(0),
  createdAt: z.number().int().nonnegative(),
});
export type MemberMindCheckpoint = z.infer<typeof MemberMindCheckpointSchema>;

// ==================== Unified Agent & Dynamic Group Tool Inputs ====================

/** Single agent dispatch specification reusable by gsorg tools and human member APIs. */
export const OrgAgentDispatchDecisionSchema = z.object({
  itemId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(200),
  mandate: z.string().trim().min(1).max(16_000),
  roleLabel: z.string().trim().min(1).max(80).optional(),
  taskType: z.string().trim().min(1).max(64).optional(),
  sessionPurpose: SessionPurposeSchema.optional(),
  providerId: z.string().trim().min(1).max(120).optional(),
  modelId: z.string().trim().min(1).max(200).optional(),
  modelEffort: z.string().trim().min(1).max(40).optional(),
  dependsOnTicketIds: z.array(z.string().trim().min(1)).max(30).optional(),
  summaryRef: z.string().trim().max(500).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(30).optional(),
  workspaceMode: WorkspaceModeV2Schema.optional(),
  accessMode: FileAccessModeSchema.optional(),
  targetPaths: z.array(z.string().trim().min(1).max(300)).max(64).optional(),
  fullCheckoutReason: FullCheckoutReasonCodeSchema.optional(),
});
export type OrgAgentDispatchDecision = z.infer<
  typeof OrgAgentDispatchDecisionSchema
>;

/** Batch dispatch input grouping one or more execution tickets under a mission/batch. */
export const OrgAgentDispatchBatchInputSchema = z.object({
  missionId: z.string().trim().min(1).nullable().optional(),
  batchId: z.string().trim().min(1).max(120).optional(),
  items: z.array(OrgAgentDispatchDecisionSchema).min(1).max(20),
});
export type OrgAgentDispatchBatchInput = z.infer<
  typeof OrgAgentDispatchBatchInputSchema
>;

/** Input schema for launching a read-only exploration plan (`org_explore`). */
export const OrgExploreInputSchema = z.object({
  goal: z.string().trim().min(1).max(4000),
  itemId: z.string().trim().min(1).nullable().optional(),
  missionId: z.string().trim().min(1).nullable().optional(),
});
export type OrgExploreInput = z.infer<typeof OrgExploreInputSchema>;

/** Input schema for retrying a failed/stopped execution ticket (`org_retry_ticket`). */
export const OrgRetryTicketInputSchema = z.object({
  ticketId: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});
export type OrgRetryTicketInput = z.infer<typeof OrgRetryTicketInputSchema>;

/** Input schema for stopping a running/queued execution ticket (`org_stop_ticket`). */
export const OrgStopTicketInputSchema = z.object({
  ticketId: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});
export type OrgStopTicketInput = z.infer<typeof OrgStopTicketInputSchema>;

/** Input schema for sending a steer/follow-up message to an active ticket (`org_message_ticket`). */
export const OrgMessageTicketInputSchema = z.object({
  ticketId: z.string().trim().min(1),
  message: z.string().trim().min(1).max(8000),
  interrupt: z.boolean().default(false),
  artifactIds: z.array(z.string().trim().min(1)).max(20).optional(),
});
export type OrgMessageTicketInput = z.infer<typeof OrgMessageTicketInputSchema>;

/** Input schema for creating a project-scoped dynamic alignment group (`org_create_group`). */
export const OrgCreateGroupInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  participantMemberIds: z.array(z.string().trim().min(1)).min(1).max(20),
  missionId: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  maxMessages: z.number().int().positive().max(50).optional(),
  maxTurnsPerMember: z.number().int().positive().max(10).optional(),
  mentionOnly: z.boolean().optional(),
  initialPromptMd: z.string().trim().max(4000).optional(),
});
export type OrgCreateGroupInput = z.infer<typeof OrgCreateGroupInputSchema>;

/** Input schema for concluding and optionally archiving a dynamic group (`org_conclude_group`). */
export const OrgConcludeGroupInputSchema = z.object({
  threadId: z.string().trim().min(1),
  summaryMd: z.string().trim().min(1).max(4000),
  archive: z.boolean().default(true),
  missionId: z.string().trim().min(1).nullable().optional(),
});
export type OrgConcludeGroupInput = z.infer<typeof OrgConcludeGroupInputSchema>;

/** Query schema for listing agents owned by or scoped to a member. */
export const MemberAgentListQuerySchema = z.object({
  status: z.string().trim().min(1).max(60).optional(),
  missionId: z.string().trim().min(1).optional(),
  includeArchived: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) => v === true || v === "true" || v === "1"),
});
export type MemberAgentListQuery = z.infer<typeof MemberAgentListQuerySchema>;

/** Input schema for spawning a child agent/ticket directly from a member context. */
export const MemberAgentSpawnInputSchema = OrgAgentDispatchDecisionSchema.extend({
  missionId: z.string().trim().min(1).nullable().optional(),
  batchId: z.string().trim().min(1).max(120).optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
});
export type MemberAgentSpawnInput = z.infer<typeof MemberAgentSpawnInputSchema>;

/** Status target accepted by bot work-item mutation tools (includes `in_review` alias). */
export const OrgWorkItemStatusTargetSchema = z.enum([
  "planned",
  "in_progress",
  "in_review",
  "waiting",
  "needs_you",
  "blocked",
  "done",
  "canceled",
]);
export type OrgWorkItemStatusTarget = z.infer<
  typeof OrgWorkItemStatusTargetSchema
>;

/** Authoritative lifecycle stage accepted by bot work-item mutation tools. */
export const OrgWorkItemLifecycleStageSchema = z.enum([
  "backlog",
  "planning",
  "executing",
  "reviewing",
  "completed",
]);
export type OrgWorkItemLifecycleStage = z.infer<
  typeof OrgWorkItemLifecycleStageSchema
>;

/** Normalizes case-insensitive and semantic priority aliases to canonical `p0`..`p3`. */
export function normalizeWorkItemPriority(
  raw: unknown,
): "p0" | "p1" | "p2" | "p3" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s === "p0" || s === "urgent" || s === "critical" || s === "blocker") return "p0";
  if (s === "p1" || s === "high") return "p1";
  if (s === "p2" || s === "medium" || s === "normal") return "p2";
  if (s === "p3" || s === "low") return "p3";
  return undefined;
}

const NormalizedOrgWorkItemPrioritySchema = z.preprocess(
  (val) => {
    const norm = normalizeWorkItemPriority(val);
    return norm !== undefined ? norm : val;
  },
  z.enum(["p0", "p1", "p2", "p3"]),
);

/** Input schema for updating a work item from a bot turn (`org_update_work_item`). */
export const OrgUpdateWorkItemInputSchema = z.object({
  itemId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  status: OrgWorkItemStatusTargetSchema.optional(),
  priority: NormalizedOrgWorkItemPrioritySchema.optional(),
  lifecycleStage: OrgWorkItemLifecycleStageSchema.nullable().optional(),
  reviewPolicy: WorkItemReviewPolicySchema.optional(),
  title: z.string().trim().min(1).max(200).optional(),
  descriptionMd: z.string().max(16_000).optional(),
  doneMeans: z.string().trim().max(1000).optional(),
  progressPct: z.number().int().min(0).max(100).optional(),
  waitingNote: z.string().trim().max(500).optional(),
  blockedReason: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(500).optional(),
});
export type OrgUpdateWorkItemInput = z.infer<
  typeof OrgUpdateWorkItemInputSchema
>;

/** Input schema for submitting a work item for human owner review (`org_submit_work_item_for_review`). */
export const OrgSubmitWorkItemForReviewInputSchema = z.object({
  itemId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  summary: z.string().trim().min(1).max(2000),
  reportTaskId: z.string().trim().min(1).nullable().optional(),
  notifyRequester: z.boolean().optional().default(true),
});
export type OrgSubmitWorkItemForReviewInput = z.input<
  typeof OrgSubmitWorkItemForReviewInputSchema
>;
export type OrgSubmitWorkItemForReviewParsed = z.output<
  typeof OrgSubmitWorkItemForReviewInputSchema
>;

/** Input schema for explicitly completing a work item (`org_complete_work_item`). */
export const OrgCompleteWorkItemInputSchema = z.object({
  itemId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  summary: z.string().trim().max(2000).optional(),
  reason: z.string().trim().max(500).optional(),
  force: z.boolean().optional(),
});
export type OrgCompleteWorkItemInput = z.infer<
  typeof OrgCompleteWorkItemInputSchema
>;

/** Input schema for recording a task-local structured decision (`org_record_decision`). */
export const OrgRecordDecisionInputSchema = z.object({
  itemId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(240),
  status: z.enum(["open", "decided", "superseded"]).optional().default("decided"),
  rationale: z.string().trim().max(4000).optional().default(""),
  options: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(200),
        pros: z.string().trim().max(500).optional(),
        cons: z.string().trim().max(500).optional(),
        chosen: z.boolean().optional(),
      }),
    )
    .max(10)
    .optional(),
  traceRef: z.string().trim().min(1).max(300).nullable().optional(),
});
export type OrgRecordDecisionInput = z.infer<
  typeof OrgRecordDecisionInputSchema
>;
