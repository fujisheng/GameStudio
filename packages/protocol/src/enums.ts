import { z } from "zod";

/** 任务状态枚举（9 个精确状态） */
export const TaskStatusSchema = z.enum([
  "backlog",
  "ready",
  "queued",
  "in_progress",
  "blocked",
  "in_review",
  "changes_requested",
  "done",
  "cancelled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/** 任务运行实例状态枚举（10 个精确状态） */
export const RunStatusSchema = z.enum([
  "starting",
  "running",
  "waiting_lock",
  "waiting_reply",
  "waiting_input",
  "paused_gate",
  "succeeded",
  "failed",
  "cancelled",
  "lost",
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

/** 卡点分类枚举（6 种类型化卡点） */
export const BlockerCategorySchema = z.enum([
  "human_decision",
  "missing_asset",
  "dependency_blocked",
  "tool_or_env_error",
  "lock_timeout",
  "spec_conflict",
]);
export type BlockerCategory = z.infer<typeof BlockerCategorySchema>;

/** 卡点状态枚举 */
export const BlockerStatusSchema = z.enum(["open", "resolved"]);
export type BlockerStatus = z.infer<typeof BlockerStatusSchema>;

/** 审批闸门类型枚举（6 种） */
export const GateTypeSchema = z.enum([
  "design_approval",
  "art_style_review",
  "interactive_review",
  "playable_qa_review",
  "release_approval",
  "custom",
]);
export type GateType = z.infer<typeof GateTypeSchema>;

/** 审批闸门通过后的流转语义（终结任务或唤醒续作） */
export const GateOnApproveSchema = z.enum(["complete_task", "resume_task"]);
export type GateOnApprove = z.infer<typeof GateOnApproveSchema>;

/** 审批闸门裁决状态枚举 */
export const GateStatusSchema = z.enum([
  "pending",
  "approved",
  "changes_requested",
  "rejected",
]);
export type GateStatus = z.infer<typeof GateStatusSchema>;

/** 产物类型枚举（7 种） */
export const ArtifactKindSchema = z.enum([
  "image",
  "markdown",
  "html_bundle",
  "video",
  "json",
  "file",
  "build_link",
]);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

/** 结构化消息类型枚举（9 种） */
export const MessageTypeSchema = z.enum([
  "chat",
  "question",
  "reply",
  "handoff",
  "spec_change",
  "escalation",
  "tool_event",
  "artifact_card",
  "blocker_card",
]);
export type MessageType = z.infer<typeof MessageTypeSchema>;

/** 角色所属部门枚举（6 个游戏研发部门） */
export const RoleDepartmentSchema = z.enum([
  "production",
  "design",
  "art",
  "engineering",
  "qa",
  "liveops",
]);
export type RoleDepartment = z.infer<typeof RoleDepartmentSchema>;

/** 角色层级枚举 */
export const RoleTierSchema = z.enum(["lead", "specialist"]);
export type RoleTier = z.infer<typeof RoleTierSchema>;

/** 成员种类枚举 */
export const MemberKindSchema = z.enum(["human", "bot", "agent", "pipeline"]);
export type MemberKind = z.infer<typeof MemberKindSchema>;

/** 任务工作区隔离模式枚举 */
export const WorkspaceModeSchema = z.enum([
  "inherit",
  "shared_locked",
  "git_worktree",
]);
export type WorkspaceMode = z.infer<typeof WorkspaceModeSchema>;

/** 项目默认工作区模式枚举 */
export const ProjectWorkspaceModeSchema = z.enum([
  "shared_locked",
  "git_worktree",
]);
export type ProjectWorkspaceMode = z.infer<typeof ProjectWorkspaceModeSchema>;

/** 标准 studio-mcp 工具名称枚举（13 个工具） */
export const McpToolNameSchema = z.enum([
  "studio_get_task_context",
  "studio_update_progress",
  "studio_create_subtask",
  "studio_list_subtasks",
  "studio_complete_task",
  "studio_fail_task",
  "studio_ask_member",
  "studio_reply_message",
  "studio_report_blocker",
  "studio_request_gate",
  "studio_acquire_lock",
  "studio_release_lock",
  "studio_upload_artifact",
]);
export type McpToolName = z.infer<typeof McpToolNameSchema>;

/** 用户权限角色枚举 */
export const UserRoleSchema = z.enum(["admin", "producer", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

/** 细粒度系统操作权限枚举（8 项核心能力范围） */
export const UserPermissionSchema = z.enum([
  "view",
  "discuss",
  "task_manage",
  "review_approve",
  "capability_manage",
  "project_manage",
  "governance_manage",
  "user_manage",
]);
export type UserPermission = z.infer<typeof UserPermissionSchema>;

/** 预设账号权限模板（供新建/编辑账号一键填充并允许微调） */
export const USER_PERMISSION_PRESETS = {
  super_admin: {
    label: "超级管理员",
    description: "全部项目可见，拥有账号与系统全量管理权限",
    role: "admin" as const,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ] as UserPermission[],
  },
  producer: {
    label: "制作人 / 主管",
    description: "可跨项目统筹研发、审批闸门与配置工作流，不含账号管理",
    role: "producer" as const,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
    ] as UserPermission[],
  },
  collaborator: {
    label: "研发协作",
    description: "在授权项目内发起讨论、组合能力包与创建派发任务",
    role: "member" as const,
    allProjects: false,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "capability_manage",
    ] as UserPermission[],
  },
  viewer: {
    label: "只读访客",
    description: "仅查看授权项目的进度、产物、工作流和讨论记录",
    role: "member" as const,
    allProjects: false,
    permissions: ["view"] as UserPermission[],
  },
} as const;

export type UserPermissionPresetKey = keyof typeof USER_PERMISSION_PRESETS;

/** 能力包分类枚举 */
export const CapabilityCategorySchema = z.enum([
  "design",
  "art",
  "engineering",
  "qa",
  "config",
  "workflow",
  "general",
]);
export type CapabilityCategory = z.infer<typeof CapabilityCategorySchema>;

/** 能力包来源类型枚举 */
export const CapabilitySourceKindSchema = z.enum([
  "manual",
  "builtin",
  "local_sync",
]);
export type CapabilitySourceKind = z.infer<typeof CapabilitySourceKindSchema>;

/** 方案讨论室写入模式枚举 */
export const DiscussionModeSchema = z.enum(["readonly_plan", "editable"]);
export type DiscussionMode = z.infer<typeof DiscussionModeSchema>;

/** 方案讨论室状态枚举 */
export const DiscussionStatusSchema = z.enum(["open", "decided", "archived"]);
export type DiscussionStatus = z.infer<typeof DiscussionStatusSchema>;

/** 工作流流水线实例状态枚举 */
export const WorkflowRunStatusSchema = z.enum([
  "active",
  "completed",
  "cancelled",
  "failed",
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

/** 项目引擎类型枚举 */
export const ProjectEngineTypeSchema = z.enum([
  "unity",
  "unreal",
  "godot",
  "web",
  "custom",
]);
export type ProjectEngineType = z.infer<typeof ProjectEngineTypeSchema>;

/** 项目状态枚举 */
export const ProjectStatusSchema = z.enum(["active", "paused", "archived"]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

/** 仓库绑定类型枚举 */
export const RepoKindSchema = z.enum(["git", "folder"]);
export type RepoKind = z.infer<typeof RepoKindSchema>;

/** Runner 操作系统枚举 */
export const RunnerOsSchema = z.enum(["darwin", "win32", "linux"]);
export type RunnerOs = z.infer<typeof RunnerOsSchema>;

/** Runner CPU 架构枚举 */
export const RunnerArchSchema = z.enum(["arm64", "x64"]);
export type RunnerArch = z.infer<typeof RunnerArchSchema>;

/** Runner 在线状态枚举 */
export const RunnerStatusSchema = z.enum(["online", "degraded", "offline"]);
export type RunnerStatus = z.infer<typeof RunnerStatusSchema>;

/** Skill 作用域枚举 */
export const SkillScopeSchema = z.enum(["studio", "project"]);
export type SkillScope = z.infer<typeof SkillScopeSchema>;

/** 任务类型枚举 */
export const TaskTypeSchema = z.enum([
  "epic",
  "design",
  "art",
  "code",
  "config",
  "qa",
  "ops",
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

/** 任务优先级枚举 */
export const TaskPrioritySchema = z.enum(["p0", "p1", "p2", "p3"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

/** 任务 DAG 依赖触发条件枚举 */
export const TaskDependencyConditionSchema = z.enum(["done", "artifact_ready"]);
export type TaskDependencyCondition = z.infer<
  typeof TaskDependencyConditionSchema
>;

/** Run 类型枚举 */
export const RunKindSchema = z.enum(["execution", "consultation", "discussion"]);
export type RunKind = z.infer<typeof RunKindSchema>;

/** 会话类型枚举 */
export const ConversationKindSchema = z.enum([
  "task_session",
  "structured_thread",
]);
export type ConversationKind = z.infer<typeof ConversationKindSchema>;

/** 消息发送者种类枚举 */
export const SenderKindSchema = z.enum(["human", "agent", "system"]);
export type SenderKind = z.infer<typeof SenderKindSchema>;

/** 两级资源锁作用域枚举 */
export const LockScopeSchema = z.enum(["project", "host"]);
export type LockScope = z.infer<typeof LockScopeSchema>;

/** 锁等待队列条目状态枚举 */
export const LockWaitStatusSchema = z.enum([
  "waiting",
  "granted",
  "cancelled",
  "timed_out",
]);
export type LockWaitStatus = z.infer<typeof LockWaitStatusSchema>;

/** 手机端直聊投递模式枚举 */
export const RunMessageModeSchema = z.enum(["queue", "interrupt"]);
export type RunMessageMode = z.infer<typeof RunMessageModeSchema>;

/** 流式转写事件类型枚举 */
export const TranscriptEventKindSchema = z.enum([
  "session_init",
  "thinking_summary",
  "assistant_delta",
  "tool_use",
  "tool_result",
  "turn_done",
]);
export type TranscriptEventKind = z.infer<typeof TranscriptEventKindSchema>;
