import { z } from "zod";
import {
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilityUiSpecSchema,
} from "./capabilities-v2.js";
import {
  SchedulingTaskTypeSchema,
} from "./scheduling-routing.js";
import {
  ArtifactKindSchema,
  BlockerCategorySchema,
  BlockerStatusSchema,
  CapabilityCategorySchema,
  CapabilitySourceKindSchema,
  ConversationKindSchema,
  DiscussionModeSchema,
  DiscussionStatusSchema,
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
  UserPermissionSchema,
  UserRoleSchema,
  WorkflowRunStatusSchema,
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

import {
  AvatarToneIdSchema,
  UserAvatarPresetIdSchema,
} from "./user-avatars.js";

/** 用户项目级可见性与可选权限覆盖 */
export const UserProjectAccessSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  projectId: z.string().min(1),
  permissionsOverride: z.array(UserPermissionSchema).nullable().default(null),
  createdAt: z.number().int(),
});
export type UserProjectAccess = z.infer<typeof UserProjectAccessSchema>;

/** 用户实体 */
export const UserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  roleTitle: z.string().trim().max(80).nullable().optional(),
  role: UserRoleSchema,
  isActive: z.boolean(),
  mustChangePassword: z.boolean().optional(),
  allProjects: z.boolean().optional(),
  permissions: z.array(UserPermissionSchema).optional(),
  projectAccess: z.array(UserProjectAccessSchema).optional(),
  avatarId: UserAvatarPresetIdSchema.optional(),
  avatarTone: AvatarToneIdSchema.nullable().optional(),
  avatarUrl: z.string().min(1).nullable().optional(),
  updatedAt: z.number().int().optional(),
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

/** 能力包（Skill）附属确定性脚本工具描述 */
export const SkillToolScriptSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  description: z.string().default(""),
  scriptPath: z.string().optional(),
});
export type SkillToolScript = z.infer<typeof SkillToolScriptSchema>;

/** 能力包（Skill）可选/依赖外部工具接入与降级描述 */
export const SkillExternalToolKindSchema = z.enum(["cli", "mcp", "api", "dcc"]);
export type SkillExternalToolKind = z.infer<typeof SkillExternalToolKindSchema>;

export const SkillExternalToolSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: SkillExternalToolKindSchema.default("cli"),
  optional: z.boolean().default(true),
  /** 本机探测用的可执行命令名（仅在 PATH 中检查存在性，不执行命令） */
  binary: z.string().optional(),
  /** 外部 API/服务所需环境变量名（任意一个非空即视为已配置） */
  envVars: z.array(z.string()).default([]),
  /** 接入配置说明（供制作人按需启用） */
  setupHint: z.string().default(""),
  /** 外部工具未就绪时的平滑降级方案说明（保证开箱可用） */
  fallbackHint: z.string().default(""),
});
export type SkillExternalToolSpec = z.infer<typeof SkillExternalToolSpecSchema>;

export const SkillReadinessStatusSchema = z.enum([
  "ready",
  "fallback",
  "missing_required",
]);
export type SkillReadinessStatus = z.infer<typeof SkillReadinessStatusSchema>;

export const SkillExternalToolReadinessSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: SkillExternalToolKindSchema,
  optional: z.boolean(),
  available: z.boolean(),
  detectedVia: z.string().nullable().default(null),
  setupHint: z.string().default(""),
  fallbackHint: z.string().default(""),
});
export type SkillExternalToolReadiness = z.infer<
  typeof SkillExternalToolReadinessSchema
>;

export const SkillReadinessReportSchema = z.object({
  skillId: z.string().min(1),
  slug: z.string().min(1),
  overallStatus: SkillReadinessStatusSchema,
  summary: z.string(),
  tools: z.array(SkillExternalToolReadinessSchema).default([]),
});
export type SkillReadinessReport = z.infer<typeof SkillReadinessReportSchema>;

/** 能力包（Skill）生命周期状态 */
export const SkillStatusSchema = z.enum(["active", "deprecated", "archived"]);
export type SkillStatus = z.infer<typeof SkillStatusSchema>;

/** 能力包（Skill）仓库实体 */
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
  category: CapabilityCategorySchema.optional(),
  preferredAgentId: z.string().nullable().optional(),
  checklist: z.array(z.string()).optional(),
  expectedOutputs: z.array(z.string()).optional(),
  sourceKind: CapabilitySourceKindSchema.optional(),
  sourcePath: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  engines: z.array(ProjectEngineTypeSchema).optional(),
  taskTypes: z.array(SchedulingTaskTypeSchema).optional(),
  genres: z.array(z.string()).optional(),
  license: z.string().nullable().optional(),
  upstream: z.string().nullable().optional(),
  externalTools: z.array(SkillExternalToolSpecSchema).optional(),
  usageCount: z.number().int().nonnegative().optional(),
  successCount: z.number().int().nonnegative().optional(),
  failureCount: z.number().int().nonnegative().optional(),
  lastUsedAt: z.number().int().nullable().optional(),
  status: SkillStatusSchema.optional(),
  toolScripts: z.array(SkillToolScriptSchema).optional(),
  engineRole: CapabilityEngineRoleSchema.nullable().optional(),
  ownerRole: CapabilityOwnerRoleSchema.nullable().optional(),
  cliSpec: CapabilityCliSpecSchema.nullable().optional(),
  cuiSpec: CapabilityCuiSpecSchema.nullable().optional(),
  uiSpec: CapabilityUiSpecSchema.nullable().optional(),
  promptLayers: CapabilityPromptLayersSchema.nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Skill = z.infer<typeof SkillSchema>;

/** 能力包附属 L2 深度参考手册文档 */
export const SkillReferenceDocSchema = z.object({
  path: z.string().min(1),
  title: z.string().min(1),
  contentMd: z.string(),
  charCount: z.number().int().nonnegative(),
});
export type SkillReferenceDoc = z.infer<typeof SkillReferenceDocSchema>;

/** 能力包完整详情响应（含完整正文、L2 深度参考手册与实时工具就绪报告） */
export const SkillDetailResponseSchema = z.object({
  skill: SkillSchema,
  references: z.array(SkillReferenceDocSchema).default([]),
  readiness: SkillReadinessReportSchema,
});
export type SkillDetailResponse = z.infer<typeof SkillDetailResponseSchema>;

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

/** 统一成员实体（人类 / 机器人 / Agent / 管线） */
export const MemberSchema = z.object({
  id: z.string().min(1),
  kind: MemberKindSchema,
  slug: z.string().nullable().optional(),
  displayName: z.string().min(1),
  roleProfileId: z.string().min(1),
  userId: z.string().nullable().default(null),
  preferredRunnerId: z.string().nullable().default(null),
  agentOverride: AgentOverrideSchema.default({}),
  avatar: z.record(z.unknown()).optional(),
  sourceTemplateId: z.string().nullable().optional(),
  sourceTemplateVersion: z.number().int().positive().nullable().optional(),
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
  capabilityIds: z.array(z.string()).optional(),
  preferredAgentId: z.string().nullable().optional(),
  workflowRunId: z.string().nullable().optional(),
  workflowStageKey: z.string().nullable().optional(),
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

/** 工作流步骤节点定义 */
export const WorkflowStageDefSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  descriptionTemplate: z.string().default(""),
  taskType: TaskTypeSchema.default("code"),
  capabilitySlugs: z.array(z.string()).default([]),
  capabilityIds: z.array(z.string()).default([]),
  dependsOn: z.array(z.string()).default([]),
  preferredAgentId: z.string().nullable().optional(),
  requireGate: z.boolean().default(false),
  gateType: GateTypeSchema.default("custom"),
  workspaceMode: WorkspaceModeSchema.default("inherit"),
});
export type WorkflowStageDef = z.infer<typeof WorkflowStageDefSchema>;

/** 可组合工作流模板实体 */
export const WorkflowTemplateSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  category: CapabilityCategorySchema.default("workflow"),
  scope: SkillScopeSchema.default("studio"),
  projectId: z.string().nullable().default(null),
  isBuiltin: z.boolean().default(false),
  stages: z.array(WorkflowStageDefSchema).min(1),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type WorkflowTemplate = z.infer<typeof WorkflowTemplateSchema>;

/** 工作流流水线实例实体 */
export const WorkflowRunSchema = z.object({
  id: z.string().min(1),
  templateId: z.string().nullable().default(null),
  templateName: z.string().min(1),
  projectId: z.string().min(1),
  epicTaskId: z.string().min(1),
  sourceDiscussionId: z.string().nullable().default(null),
  title: z.string().min(1),
  goalMd: z.string().default(""),
  status: WorkflowRunStatusSchema.default("active"),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

/** 方案讨论室附件实体 */
export const DiscussionAttachmentSchema = z.object({
  id: z.string().min(1),
  discussionId: z.string().min(1),
  uploadedByUserId: z.string().nullable().default(null),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  isImage: z.boolean().default(false),
  createdAt: z.number().int(),
});
export type DiscussionAttachment = z.infer<typeof DiscussionAttachmentSchema>;

/** 方案讨论室话题实体 */
export const DiscussionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().default(null),
  title: z.string().min(1),
  topicMd: z.string().default(""),
  summaryMd: z.string().default(""),
  mode: DiscussionModeSchema.default("readonly_plan"),
  status: DiscussionStatusSchema.default("open"),
  capabilityIds: z.array(z.string()).default([]),
  preferredAgentId: z.string().nullable().default(null),
  runnerId: z.string().nullable().default(null),
  externalSessionId: z.string().nullable().default(null),
  activeRunId: z.string().nullable().default(null),
  attachmentIds: z.array(z.string()).default([]),
  promotedTaskId: z.string().nullable().default(null),
  promotedWorkflowRunId: z.string().nullable().default(null),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Discussion = z.infer<typeof DiscussionSchema>;

/** 方案讨论室工具过程事件 */
export const DiscussionToolEventSchema = z.object({
  seq: z.number().int().nonnegative(),
  eventKind: z.string().min(1),
  toolName: z.string().optional(),
  text: z.string().optional(),
  payload: z.record(z.unknown()).optional(),
});
export type DiscussionToolEvent = z.infer<typeof DiscussionToolEventSchema>;

/** 方案讨论室消息实体 */
export const DiscussionMessageSchema = z.object({
  id: z.string().min(1),
  discussionId: z.string().min(1),
  senderKind: SenderKindSchema,
  senderUserId: z.string().nullable().default(null),
  senderLabel: z.string().min(1),
  agentId: z.string().nullable().default(null),
  capabilityIds: z.array(z.string()).default([]),
  bodyMd: z.string(),
  attachmentIds: z.array(z.string()).default([]),
  toolEvents: z.array(DiscussionToolEventSchema).default([]),
  createdAt: z.number().int(),
});
export type DiscussionMessage = z.infer<typeof DiscussionMessageSchema>;
