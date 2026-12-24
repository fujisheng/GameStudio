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

/** GET /api/studio/overview 响应体 */
export const StudioOverviewResponseSchema = z.object({
  generatedAt: z.number().int().nonnegative(),
  filter: StudioOverviewFilterSchema,
  totals: StudioOverviewTotalsSchema,
  projects: z.array(StudioOverviewProjectCardSchema),
  needsYouWorkItems: z.array(StudioOverviewNeedsYouWorkItemSchema),
});
export type StudioOverviewResponse = z.infer<
  typeof StudioOverviewResponseSchema
>;
export type StudioOverview = StudioOverviewResponse;
