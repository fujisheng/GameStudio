import { z } from "zod";
import { MemberKindSchema, ProjectStatusSchema } from "./enums.js";
import { StudioGlobalBoardProjectPulseSchema } from "./studio-global-dispatch.js";
import {
  WorkItemNeedsYouOptionSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
} from "./work-items.js";

/** 全局总览筛选条件（all / attention / running / needs_you） */
export const StudioOverviewFilterSchema = z.enum([
  "all",
  "attention",
  "running",
  "needs_you",
]);
export type StudioOverviewFilter = z.infer<typeof StudioOverviewFilterSchema>;

/** GET /api/studio/overview 查询参数 */
export const StudioOverviewQuerySchema = z.object({
  filter: StudioOverviewFilterSchema.optional().default("all"),
});
export type StudioOverviewQuery = z.infer<typeof StudioOverviewQuerySchema>;

/** 全局总览项目健康度分类 */
export const StudioOverviewHealthSchema = z.enum([
  "attention",
  "risk",
  "normal",
  "idle",
]);
export type StudioOverviewHealth = z.infer<typeof StudioOverviewHealthSchema>;

/** 扩展后的项目脉冲信息（兼容 StudioGlobalBoardProjectPulse 并补充设计所需可序列化字段） */
export const StudioOverviewProjectPulseSchema =
  StudioGlobalBoardProjectPulseSchema.extend({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().default(""),
    projectStatus: ProjectStatusSchema,
    icon: z.string().nullable().default(null),
    color: z.string().nullable().default(null),
    active: z.boolean(),
  });
export type StudioOverviewProjectPulse = z.infer<
  typeof StudioOverviewProjectPulseSchema
>;

/** 项目当前活跃里程碑摘要 */
export const StudioOverviewMilestoneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  progressPct: z.number().int().min(0).max(100),
  dueAt: z.number().int().nullable(),
});
export type StudioOverviewMilestone = z.infer<
  typeof StudioOverviewMilestoneSchema
>;

/** 项目重点任务摘要 */
export const StudioOverviewKeyItemSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  title: z.string().min(1),
  priority: WorkItemPrioritySchema,
  status: WorkItemStatusSchema,
});
export type StudioOverviewKeyItem = z.infer<
  typeof StudioOverviewKeyItemSchema
>;

/** 项目主管最新摘要片段 */
export const StudioOverviewDirectorSnippetSchema = z.object({
  text: z.string().min(1),
  at: z.number().int().nonnegative(),
});
export type StudioOverviewDirectorSnippet = z.infer<
  typeof StudioOverviewDirectorSnippetSchema
>;

/** 运行中成员 / Agent 简要信息 */
export const StudioOverviewRunningMemberSchema = z.object({
  memberId: z.string().min(1),
  displayName: z.string().min(1),
  kind: MemberKindSchema,
  avatar: z.record(z.unknown()).default({}),
});
export type StudioOverviewRunningMember = z.infer<
  typeof StudioOverviewRunningMemberSchema
>;

/** 全局总览项目卡片聚合数据 */
export const StudioOverviewProjectCardSchema = z.object({
  pulse: StudioOverviewProjectPulseSchema,
  milestone: StudioOverviewMilestoneSchema.nullable(),
  keyItem: StudioOverviewKeyItemSchema.nullable(),
  directorSnippet: StudioOverviewDirectorSnippetSchema.nullable(),
  runningMembers: z.array(StudioOverviewRunningMemberSchema).default([]),
  needsYouCount: z.number().int().nonnegative(),
  todaySpendUsd: z.number().nonnegative().nullable(),
  health: StudioOverviewHealthSchema,
});
export type StudioOverviewProjectCard = z.infer<
  typeof StudioOverviewProjectCardSchema
>;

/** 跨项目待我拍板工作项聚合条目 */
export const StudioOverviewNeedsYouWorkItemSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  projectSlug: z.string().min(1),
  number: z.number().int().positive(),
  key: z.string().min(1),
  title: z.string().min(1),
  priority: WorkItemPrioritySchema,
  status: z.literal("needs_you"),
  source: z.literal("work_item"),
  question: z.string().min(1),
  summary: z.string().default(""),
  options: z.array(WorkItemNeedsYouOptionSchema).default([]),
  multiSelect: z.boolean().optional(),
  needsYouMemberId: z.string().nullable(),
  dispatchMessageId: z.string().nullable().optional(),
  assignee: StudioOverviewRunningMemberSchema.nullable(),
  dueAt: z.number().int().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type StudioOverviewNeedsYouWorkItem = z.infer<
  typeof StudioOverviewNeedsYouWorkItemSchema
>;

/** 全局总览顶部 KPI 汇总（基于全部可访问项目，不受 filter 过滤影响） */
export const StudioOverviewTotalsSchema = z.object({
  totalProjects: z.number().int().nonnegative(),
  activeProjects: z.number().int().nonnegative(),
  attentionProjects: z.number().int().nonnegative(),
  runningProjects: z.number().int().nonnegative(),
  runningAgents: z.number().int().nonnegative(),
  needsYou: z.number().int().nonnegative(),
  todaySpendUsd: z.number().nonnegative().nullable(),
  budgetRemainingPct: z.number().int().min(0).max(100).nullable(),
});
export type StudioOverviewTotals = z.infer<typeof StudioOverviewTotalsSchema>;

/** 待我拍板数量分项明细（保证 totals.needsYou 与各来源去重一致） */
export const StudioOverviewNeedsYouBreakdownSchema = z.object({
  workItems: z.number().int().nonnegative(),
  dispatchDecisions: z.number().int().nonnegative(),
  memberProposals: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type StudioOverviewNeedsYouBreakdown = z.infer<
  typeof StudioOverviewNeedsYouBreakdownSchema
>;

/** 跨项目未绑定至 needs_you 工作项的待拍板调度决策卡 */
export const StudioOverviewPendingDispatchDecisionSchema = z.object({
  messageId: z.string().min(1),
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  projectSlug: z.string().min(1),
  title: z.string().min(1),
  question: z.string().default(""),
  options: z.array(WorkItemNeedsYouOptionSchema).default([]),
  workerJobId: z.string().nullable().optional(),
  workItemId: z.string().nullable().optional(),
  mergeQueueDecision: z.boolean().optional(),
  dependencyDecision: z.boolean().optional(),
  createdAt: z.number().int().nonnegative(),
});
export type StudioOverviewPendingDispatchDecision = z.infer<
  typeof StudioOverviewPendingDispatchDecisionSchema
>;

/** 单项目拍板接口：待审成员提议 */
export const ProjectDecisionMemberProposalSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  displayName: z.string().min(1),
  purposeMd: z.string().default(""),
  createdAt: z.number().int().nonnegative(),
});
export type ProjectDecisionMemberProposal = z.infer<
  typeof ProjectDecisionMemberProposalSchema
>;

/** 单项目拍板接口：旧版门禁摘要 */
export const ProjectDecisionLegacyGateSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  taskTitle: z.string().nullable().optional(),
  title: z.string().min(1),
  summaryMd: z.string().default(""),
  createdAt: z.number().int().nonnegative(),
});
export type ProjectDecisionLegacyGate = z.infer<
  typeof ProjectDecisionLegacyGateSchema
>;

/** 单项目拍板接口：旧版阻塞摘要 */
export const ProjectDecisionLegacyBlockerSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  taskTitle: z.string().nullable().optional(),
  title: z.string().min(1),
  detailMd: z.string().default(""),
  createdAt: z.number().int().nonnegative(),
});
export type ProjectDecisionLegacyBlocker = z.infer<
  typeof ProjectDecisionLegacyBlockerSchema
>;

/** GET /api/projects/:projectId/decisions 统一去重响应体 */
export const ProjectDecisionsResponseSchema = z.object({
  projectId: z.string().min(1),
  generatedAt: z.number().int().nonnegative(),
  workItemDecisions: z.array(StudioOverviewNeedsYouWorkItemSchema),
  dispatchDecisions: z.array(StudioOverviewPendingDispatchDecisionSchema),
  memberProposals: z.array(ProjectDecisionMemberProposalSchema),
  legacyInbox: z
    .object({
      gates: z.array(ProjectDecisionLegacyGateSchema),
      blockers: z.array(ProjectDecisionLegacyBlockerSchema),
    })
    .optional(),
  counts: z.object({
    workItems: z.number().int().nonnegative(),
    dispatchDecisions: z.number().int().nonnegative(),
    memberProposals: z.number().int().nonnegative(),
    legacyGates: z.number().int().nonnegative(),
    legacyBlockers: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
});
export type ProjectDecisionsResponse = z.infer<
  typeof ProjectDecisionsResponseSchema
>;

/** GET /api/studio/overview 响应体 */
export const StudioOverviewResponseSchema = z.object({
  generatedAt: z.number().int().nonnegative(),
  filter: StudioOverviewFilterSchema,
  totals: StudioOverviewTotalsSchema,
  projects: z.array(StudioOverviewProjectCardSchema),
  needsYouWorkItems: z.array(StudioOverviewNeedsYouWorkItemSchema),
  needsYouBreakdown: StudioOverviewNeedsYouBreakdownSchema.optional(),
  pendingDispatchDecisions: z
    .array(StudioOverviewPendingDispatchDecisionSchema)
    .optional(),
});
export type StudioOverviewResponse = z.infer<
  typeof StudioOverviewResponseSchema
>;
export type StudioOverview = StudioOverviewResponse;
