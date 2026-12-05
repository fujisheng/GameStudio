import { z } from "zod";
import {
  ArtifactKindSchema,
  BlockerCategorySchema,
  BlockerStatusSchema,
  ConversationKindSchema,
  GateOnApproveSchema,
  GateStatusSchema,
  GateTypeSchema,
  LockScopeSchema,
  LockWaitStatusSchema,
  MemberKindSchema,
  MessageTypeSchema,
  ProjectEngineTypeSchema,
  ProjectStatusSchema,
  ProjectWorkspaceModeSchema,
  RepoKindSchema,
  RoleDepartmentSchema,
  RoleTierSchema,
  RunKindSchema,
  RunStatusSchema,
  RunnerArchSchema,
  RunnerOsSchema,
  RunnerStatusSchema,
  SenderKindSchema,
  SkillScopeSchema,
  TaskDependencyConditionSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  TaskTypeSchema,
  UserRoleSchema,
  WorkspaceModeSchema,
} from "./enums.js";

/** 无状态 HMAC-SHA256 任务运行令牌载荷 */
export const TaskTokenPayloadSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().min(1),
  memberId: z.string().min(1),
  roleProfileId: z.string().min(1),
  exp: z.number().int().positive(),
});
export type TaskTokenPayload = z.infer<typeof TaskTokenPayloadSchema>;

/** 用户实体 */
export const UserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  role: UserRoleSchema,
  isActive: z.boolean(),
  createdAt: z.number().int(),
});
export type User = z.infer<typeof UserSchema>;

/** 项目实体 */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  engineType: ProjectEngineTypeSchema,
  priority: z.number().int().min(1).max(100).default(50),
  status: ProjectStatusSchema.default("active"),
  defaultWorkspaceMode: ProjectWorkspaceModeSchema.default("shared_locked"),
  baseBranch: z.string().min(1).default("main"),
  gitRemote: z.string().min(1).default("origin"),
  artifactRetentionDays: z.number().int().positive().default(30),
  settings: z.record(z.unknown()).default({}),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Project = z.infer<typeof ProjectSchema>;

/** Runner 与项目本地目录绑定 */
export const RunnerProjectBindingSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  runnerId: z.string().min(1),
  localPath: z.string().min(1),
  repoKind: RepoKindSchema.default("git"),
  adapterMetadata: z.record(z.unknown()).default({}),
  projectLocks: z.array(z.string()).default([]),
  isPrimary: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export type RunnerProjectBinding = z.infer<typeof RunnerProjectBindingSchema>;

/** Runner 执行节点实体 */
export const RunnerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  os: RunnerOsSchema,
  arch: RunnerArchSchema,
  adapterType: z.string().min(1).default("native-cli"),
  status: RunnerStatusSchema,
  installedAgents: z.array(z.string()).default([]),
  capabilities: z.array(z.string()).default([]),
  maxConcurrentRuns: z.number().int().positive().default(4),
  resourcePools: z.record(z.number().int().nonnegative()).default({}),
  artifactsRoot: z.string().nullable().default(null),
  cacheRoot: z.string().nullable().default(null),
  lastHeartbeatAt: z.number().int().nullable().default(null),
});
export type Runner = z.infer<typeof RunnerSchema>;

/** Skill 仓库实体 */
export const SkillSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  scope: SkillScopeSchema,
  projectId: z.string().nullable().default(null),
  name: z.string().min(1),
  description: z.string().default(""),
  version: z.number().int().positive().default(1),
  contentMd: z.string(),
  bundlePath: z.string().nullable().default(null),
  contentHash: z.string().min(1),
  requiredTools: z.array(z.string()).default([]),
  requiredLocks: z.array(z.string()).default([]),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Skill = z.infer<typeof SkillSchema>;

/** 角色权限配置 */
export const RolePermissionsSchema = z.object({
  canCreateTask: z.boolean().default(false),
  canAssignTask: z.boolean().default(false),
  canApproveInternalGate: z.boolean().default(false),
  canApproveProducerGate: z.boolean().default(false),
});
export type RolePermissions = z.infer<typeof RolePermissionsSchema>;

/** 可组合角色能力包 */
export const RoleProfileSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  department: RoleDepartmentSchema,
  tier: RoleTierSchema,
  systemPrompt: z.string().default(""),
  skillIds: z.array(z.string()).default([]),
  defaultAgentId: z.string().min(1),
  defaultModel: z.string().nullable().default(null),
  defaultEffort: z.string().nullable().default(null),
  requiredCapabilities: z.array(z.string()).default([]),
  defaultWorkspaceMode: WorkspaceModeSchema.default("inherit"),
  permissions: RolePermissionsSchema,
});
export type RoleProfile = z.infer<typeof RoleProfileSchema>;

/** Agent 成员个性化覆盖配置 */
export const AgentOverrideSchema = z.object({
  agentId: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  extraSkillIds: z.array(z.string()).optional(),
});
export type AgentOverride = z.infer<typeof AgentOverrideSchema>;

/** 统一成员实体（人类 / Agent / 管线） */
export const MemberSchema = z.object({
  id: z.string().min(1),
  kind: MemberKindSchema,
  displayName: z.string().min(1),
  roleProfileId: z.string().min(1),
  userId: z.string().nullable().default(null),
  preferredRunnerId: z.string().nullable().default(null),
  agentOverride: AgentOverrideSchema.default({}),
  isActive: z.boolean().default(true),
});
export type Member = z.infer<typeof MemberSchema>;

/** 项目成员绑定 */
export const ProjectMemberSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  roleOverrideId: z.string().nullable().default(null),
  runnerOverrideId: z.string().nullable().default(null),
  enabled: z.boolean().default(true),
});
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

/** 任务实体 */
export const TaskSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  parentTaskId: z.string().nullable().default(null),
  title: z.string().min(1),
  description: z.string().default(""),
  acceptanceCriteria: z.string().default(""),
  taskType: TaskTypeSchema,
  priority: TaskPrioritySchema.default("p2"),
  assigneeMemberId: z.string().nullable().default(null),
  creatorMemberId: z.string().min(1),
  reviewerMemberId: z.string().nullable().default(null),
  status: TaskStatusSchema,
  workspaceMode: WorkspaceModeSchema.default("inherit"),
  epicBranch: z.string().nullable().default(null),
  requiredLocks: z.array(z.string()).default([]),
  requireFinalGate: z.boolean().default(false),
  progressPct: z.number().int().min(0).max(100).default(0),
  statusSummary: z.string().default(""),
  activeRunId: z.string().nullable().default(null),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Task = z.infer<typeof TaskSchema>;

/** 任务 DAG 依赖边 */
export const TaskDependencySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  dependsOnTaskId: z.string().min(1),
  condition: TaskDependencyConditionSchema.default("done"),
});
export type TaskDependency = z.infer<typeof TaskDependencySchema>;

/** 任务运行实例实体 */
export const TaskRunSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  memberId: z.string().min(1),
  attemptNo: z.number().int().positive(),
  runKind: RunKindSchema.default("execution"),
  runnerId: z.string().min(1),
  adapterType: z.string().min(1).default("native-cli"),
  agentId: z.string().min(1),
  externalSessionId: z.string().nullable().default(null),
  pid: z.number().int().nullable().default(null),
  branchName: z.string().nullable().default(null),
  baseCommitSha: z.string().nullable().default(null),
  headCommitSha: z.string().nullable().default(null),
  worktreePath: z.string().nullable().default(null),
  adapterState: z.record(z.unknown()).default({}),
  syncedSkillHashes: z.record(z.string()).default({}),
  status: RunStatusSchema,
  startedAt: z.number().int(),
  lastActivityAt: z.number().int(),
  endedAt: z.number().int().nullable().default(null),
  outcomeSummary: z.string().nullable().default(null),
});
export type TaskRun = z.infer<typeof TaskRunSchema>;

/** 类型化卡点实体 */
export const BlockerSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().nullable().default(null),
  reportedByMemberId: z.string().min(1),
  ownerMemberId: z.string().nullable().default(null),
  category: BlockerCategorySchema,
  title: z.string().min(1),
  detailMd: z.string().default(""),
  suggestedOptions: z.array(z.string()).default([]),
  status: BlockerStatusSchema.default("open"),
  resolutionNote: z.string().nullable().default(null),
  resolvedByMemberId: z.string().nullable().default(null),
  resolvedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int(),
});
export type Blocker = z.infer<typeof BlockerSchema>;

/** 富媒体审批闸门实体 */
export const GateSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().nullable().default(null),
  gateType: GateTypeSchema,
  onApprove: GateOnApproveSchema,
  title: z.string().min(1),
  summaryMd: z.string().default(""),
  reviewerMemberId: z.string().nullable().default(null),
  artifactIds: z.array(z.string()).default([]),
  interactiveSchema: z.record(z.unknown()).nullable().default(null),
  status: GateStatusSchema.default("pending"),
  responseComment: z.string().nullable().default(null),
  responsePayload: z.record(z.unknown()).nullable().default(null),
  decidedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int(),
});
export type Gate = z.infer<typeof GateSchema>;

/** 产物实体 */
export const ArtifactSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().nullable().default(null),
  uploadedByMemberId: z.string().min(1),
  kind: ArtifactKindSchema,
  name: z.string().min(1),
  storageRelPath: z.string().min(1),
  entryFile: z.string().nullable().default(null),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  metadata: z.record(z.unknown()).default({}),
  pinned: z.boolean().default(false),
  createdAt: z.number().int(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

/** 会话实体 */
export const ConversationSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  kind: ConversationKindSchema,
  createdAt: z.number().int(),
});
export type Conversation = z.infer<typeof ConversationSchema>;

/** 结构化消息实体 */
export const MessageSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  senderMemberId: z.string().nullable().default(null),
  senderKind: SenderKindSchema,
  msgType: MessageTypeSchema,
  bodyMd: z.string(),
  payload: z.record(z.unknown()).default({}),
  sourceExternalId: z.string().nullable().default(null),
  turnPairId: z.string().nullable().default(null),
  replyToMessageId: z.string().nullable().default(null),
  createdAt: z.number().int(),
});
export type Message = z.infer<typeof MessageSchema>;

/** 两级资源锁实体 */
export const ResourceLockSchema = z.object({
  id: z.string().min(1),
  lockKey: z.string().min(1),
  runnerId: z.string().min(1),
  scope: LockScopeSchema,
  projectId: z.string().nullable().default(null),
  resourceName: z.string().min(1),
  holderRunId: z.string().min(1),
  holderTaskId: z.string().min(1),
  leaseToken: z.string().min(1),
  leaseExpiresAt: z.number().int(),
  acquiredAt: z.number().int(),
});
export type ResourceLock = z.infer<typeof ResourceLockSchema>;

/** 锁等待队列条目实体 */
export const LockWaitQueueItemSchema = z.object({
  id: z.string().min(1),
  lockKey: z.string().min(1),
  runnerId: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().min(1),
  projectPriority: z.number().int(),
  taskPriorityRank: z.number().int(),
  status: LockWaitStatusSchema,
  requestedAt: z.number().int(),
});
export type LockWaitQueueItem = z.infer<typeof LockWaitQueueItemSchema>;
