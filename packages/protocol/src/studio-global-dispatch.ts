import { z } from "zod";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  ChatQuoteSchema,
} from "./chat-quotes.js";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  DispatchAttachmentSchema,
} from "./dispatch-attachments.js";
import { ProjectEngineTypeSchema, ProjectStatusSchema } from "./enums.js";
import { SchedulingTaskTypeSchema } from "./scheduling-routing.js";
import {
  DispatchActivityIdSchema,
  ModelCapabilityIdSchema,
  TaskDifficultySchema,
} from "./capability-dispatch.js";
import { TaskReportSourceSchema, TaskReportTypeSchema } from "./task-reports.js";
import {
  TicketDependencyBlockedStateSchema,
  TicketDependencyProgressSchema,
  TicketDependencySpecSchema,
  DependencyBarrierModeSchema,
  DependencyBarrierScopeSchema,
  DependencyConditionSchema,
  DependencyFailurePolicySchema,
} from "./scheduling-dependencies.js";
import { WorkerLivePhaseSchema } from "./worker-stream.js";

/** 工作室通用区全局总控保留作用域 ID（禁止写入 projects 表） */
export const STUDIO_GLOBAL_SCOPE_ID = "__studio_global__" as const;

export const StudioGlobalThreadStatusSchema = z.enum([
  "idle",
  "planning",
  "working",
  "needs_you",
  "new_outcome",
  "error",
]);
export type StudioGlobalThreadStatus = z.infer<
  typeof StudioGlobalThreadStatusSchema
>;

export const StudioGlobalBoardTaskStatusSchema = z.enum([
  "queued",
  "starting",
  "running",
  "needs_input",
  "done",
  "failed",
  "stopped",
]);
export type StudioGlobalBoardTaskStatus = z.infer<
  typeof StudioGlobalBoardTaskStatusSchema
>;

export const StudioGlobalTicketStatusSchema = z.enum([
  "waiting_deps",
  "queued",
  "running",
  "waiting_human",
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "merged",
  "blocked",
  "failed",
  "stopped",
]);
export type StudioGlobalTicketStatus = z.infer<
  typeof StudioGlobalTicketStatusSchema
>;

export const StudioGlobalTaskReportBriefSchema = z.object({
  taskId: z.string().min(1),
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  projectSlug: z.string().min(1),
  title: z.string().min(1),
  roleLabel: z.string().min(1),
  status: z.string().min(1),
  reportType: TaskReportTypeSchema.optional(),
  source: TaskReportSourceSchema,
  executiveSummary: z.string(),
  decisionsCount: z.number().int().nonnegative(),
  technicalChoicesCount: z.number().int().nonnegative(),
  completenessScore: z.number().int().min(0).max(8),
  completenessTotal: z.number().int().min(1).max(8),
  updatedAt: z.number().int().nonnegative(),
  finishedAt: z.number().int().nonnegative().nullable(),
});
export type StudioGlobalTaskReportBrief = z.infer<
  typeof StudioGlobalTaskReportBriefSchema
>;

export const StudioGlobalBoardTaskItemSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  projectSlug: z.string().min(1),
  title: z.string().min(1),
  roleLabel: z.string().min(1),
  taskType: SchedulingTaskTypeSchema.optional(),
  status: StudioGlobalBoardTaskStatusSchema,
  ticketStatus: StudioGlobalTicketStatusSchema.nullable().optional(),
  originScope: z.enum(["project", "studio_global"]),
  originGlobalMessageId: z.string().nullable().optional(),
  agentId: z.string().min(1),
  modelId: z.string().nullable(),
  effectiveModelLabel: z.string().optional(),
  modelTier: z.enum(["t1", "t2", "t3"]).optional(),
  livePhase: WorkerLivePhaseSchema.nullable().optional(),
  liveToolTitle: z.string().nullable().optional(),
  blockedReason: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
  resultSummary: z.string().nullable().optional(),
  hasReport: z.boolean(),
  reportSummary: z.string().nullable().optional(),
  isStale: z.boolean(),
  staleReason: z.string().nullable().optional(),
  entryKind: z.enum(["work_item", "standalone_ticket"]).optional(),
  workItemId: z.string().nullable().optional(),
  workItemNumber: z.number().int().positive().nullable().optional(),
  ownerMemberId: z.string().nullable().optional(),
  ownerDisplayName: z.string().nullable().optional(),
  ownerKind: z.enum(["human", "bot", "agent", "pipeline"]).nullable().optional(),
  assigneeMemberId: z.string().nullable().optional(),
  assigneeDisplayName: z.string().nullable().optional(),
  assigneeKind: z.enum(["human", "bot", "agent", "pipeline"]).nullable().optional(),
  dueAt: z.number().int().nullable().optional(),
  priority: z.enum(["p0", "p1", "p2", "p3"]).nullable().optional(),
  linkedTicketsCount: z.number().int().nonnegative().optional(),
  dependencyProgress: TicketDependencyProgressSchema.nullable().optional(),
  dependencyBlocked: TicketDependencyBlockedStateSchema.nullable().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  finishedAt: z.number().int().nonnegative().nullable(),
});
export type StudioGlobalBoardTaskItem = z.infer<
  typeof StudioGlobalBoardTaskItemSchema
>;

export const StudioGlobalBoardProjectPulseSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  slug: z.string().min(1),
  engineType: ProjectEngineTypeSchema,
  status: z.enum([
    "idle",
    "planning",
    "working",
    "needs_you",
    "new_outcome",
    "error",
    "paused",
  ]),
  activeGoal: z.string(),
  latestDigest: z.string(),
  repoPath: z.string().nullable(),
  runningCount: z.number().int().nonnegative(),
  queuedCount: z.number().int().nonnegative(),
  attentionCount: z.number().int().nonnegative(),
  doneTodayCount: z.number().int().nonnegative(),
  doneCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  reportCount: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type StudioGlobalBoardProjectPulse = z.infer<
  typeof StudioGlobalBoardProjectPulseSchema
>;

export const StudioGlobalBoardQuerySchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  status: z.enum(["all", "active", "attention", "done"]).optional().default("all"),
  memberFilter: z
    .enum(["all", "mine", "unclaimed", "human", "bot"])
    .optional()
    .default("all"),
  memberId: z.string().trim().min(1).optional(),
  q: z.string().trim().max(200).optional(),
  includeRecentDone: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) => {
      if (v === undefined) return true;
      if (typeof v === "boolean") return v;
      return v === "true" || v === "1";
    }),
  recentDoneLimit: z.coerce.number().int().min(0).max(20).optional().default(3),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
});
export type StudioGlobalBoardQuery = z.infer<typeof StudioGlobalBoardQuerySchema>;

export const StudioGlobalBoardResponseSchema = z.object({
  generatedAt: z.number().int().nonnegative(),
  capacity: z.object({
    used: z.number().int().nonnegative(),
    max: z.number().int().positive(),
    queued: z.number().int().nonnegative(),
  }),
  projects: z.array(StudioGlobalBoardProjectPulseSchema),
  tasks: z.array(StudioGlobalBoardTaskItemSchema),
  recentReports: z.array(StudioGlobalTaskReportBriefSchema),
  totals: z.object({
    projectCount: z.number().int().nonnegative(),
    activeProjectCount: z.number().int().nonnegative(),
    runningCount: z.number().int().nonnegative(),
    queuedCount: z.number().int().nonnegative(),
    attentionCount: z.number().int().nonnegative(),
    doneTodayCount: z.number().int().nonnegative(),
    reportCount: z.number().int().nonnegative(),
  }),
});
export type StudioGlobalBoardResponse = z.infer<
  typeof StudioGlobalBoardResponseSchema
>;

export const SendGlobalDispatchMessageSchema = z
  .object({
    text: z.string().max(8000).optional().default(""),
    targetProjectIds: z
      .array(z.string().trim().min(1).max(120))
      .max(20)
      .optional()
      .default([]),
    attachmentIds: z
      .array(z.string().trim().min(1).max(120))
      .max(DISPATCH_MESSAGE_MAX_ATTACHMENTS)
      .optional()
      .default([]),
    quotes: z
      .array(ChatQuoteSchema)
      .max(CHAT_MESSAGE_MAX_QUOTES)
      .optional()
      .default([]),
  })
  .transform((data) => ({
    text: data.text.trim(),
    targetProjectIds: Array.from(new Set(data.targetProjectIds)),
    attachmentIds: Array.from(new Set(data.attachmentIds)),
    ...(data.quotes.length > 0 ? { quotes: data.quotes } : {}),
  }))
  .refine(
    (data) =>
      data.text.length > 0 ||
      data.attachmentIds.length > 0 ||
      Boolean(data.quotes?.some((q) => Boolean(q.note?.trim()))),
    {
      message: "请输入消息内容或至少附带一张图片",
      path: ["text"],
    },
  );
export type SendGlobalDispatchMessageInput = z.infer<
  typeof SendGlobalDispatchMessageSchema
>;

export const GetGlobalDispatchStateQuerySchema = z.object({
  messageLimit: z.coerce.number().int().min(1).max(200).optional(),
});

export const ListGlobalDispatchMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  beforeCursor: z.string().trim().min(1).max(200).optional(),
  afterCursor: z.string().trim().min(1).max(200).optional(),
  aroundMessageId: z.string().trim().min(1).max(200).optional(),
});

export const GlobalRouteDecisionItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("accept"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1),
    title: z.string().min(1).max(200),
    mandate: z.string().min(1),
    roleLabel: z.string().optional(),
    taskType: SchedulingTaskTypeSchema.optional(),
    activity: DispatchActivityIdSchema.optional(),
    difficulty: TaskDifficultySchema.optional(),
    requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
    requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
    workspaceMode: z.enum(["isolated_worktree", "serial_shared"]).optional(),
    localKey: z.string().trim().min(1).max(80).optional(),
    dependsOn: z.array(z.string()).optional(),
    dependsOnKeys: z.array(z.string()).optional(),
    dependencySpec: TicketDependencySpecSchema.partial().optional(),
    providerId: z.string().optional(),
    modelId: z.string().nullable().optional(),
    priorityHuman: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("update_deps"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1),
    ticketId: z.string().min(1),
    addDependsOn: z.array(z.string()).optional(),
    removeDependsOn: z.array(z.string()).optional(),
    detachBarrier: z.boolean().optional(),
    barrier: DependencyBarrierModeSchema.optional(),
    barrierScope: DependencyBarrierScopeSchema.optional(),
    condition: DependencyConditionSchema.optional(),
    onFailure: DependencyFailurePolicySchema.optional(),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal("attach"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1),
    ticketId: z.string().min(1),
    note: z.string().min(1),
  }),
  z.object({
    kind: z.literal("stop"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1),
    ticketId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal("ignore"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1).optional(),
    reason: z.string().min(1),
  }),
]);
export type GlobalRouteDecisionItem = z.infer<
  typeof GlobalRouteDecisionItemSchema
>;

export const StudioGlobalDispatchAttachmentSchema = DispatchAttachmentSchema;

export const GlobalCoordStarterGenreSchema = z.enum([
  "tower_defense",
  "roguelike",
  "card",
  "puzzle",
  "adventure",
  "custom",
]);
export type GlobalCoordStarterGenre = z.infer<
  typeof GlobalCoordStarterGenreSchema
>;

export const GlobalCoordCreateProjectArgsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  idea: z.string().trim().min(1).max(4000),
  engineType: ProjectEngineTypeSchema.optional().default("web"),
  genre: GlobalCoordStarterGenreSchema.optional(),
  artStyle: z.string().trim().max(60).optional(),
  localPath: z.string().trim().min(1).max(500).optional(),
  autoStart: z.boolean().optional().default(false),
  requireConfirmation: z.boolean().optional(),
  triggerId: z.string().trim().min(1).optional(),
});
export type GlobalCoordCreateProjectArgs = z.infer<
  typeof GlobalCoordCreateProjectArgsSchema
>;

export const GlobalCoordUpdateProjectStatusArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  status: ProjectStatusSchema,
  reason: z.string().trim().max(500).optional(),
});
export type GlobalCoordUpdateProjectStatusArgs = z.infer<
  typeof GlobalCoordUpdateProjectStatusArgsSchema
>;

export const GlobalCoordGetTicketReportArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  ticketId: z.string().trim().min(1),
});
export type GlobalCoordGetTicketReportArgs = z.infer<
  typeof GlobalCoordGetTicketReportArgsSchema
>;

export const GlobalCoordListCapabilitiesArgsSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type GlobalCoordListCapabilitiesArgs = z.infer<
  typeof GlobalCoordListCapabilitiesArgsSchema
>;

export const GlobalCoordRetryTicketArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  ticketId: z.string().trim().min(1),
});
export type GlobalCoordRetryTicketArgs = z.infer<
  typeof GlobalCoordRetryTicketArgsSchema
>;

export const GlobalCoordRequestStatusArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  ticketId: z.string().trim().min(1),
});
export type GlobalCoordRequestStatusArgs = z.infer<
  typeof GlobalCoordRequestStatusArgsSchema
>;

export const GlobalCoordReadHistoryArgsSchema = z.object({
  limit: z.number().int().min(1).max(60).optional(),
  beforeMessageId: z.string().trim().min(1).max(120).optional(),
  query: z.string().trim().min(1).max(200).optional(),
  role: z.enum(["all", "user", "dispatcher"]).optional(),
});
export type GlobalCoordReadHistoryArgs = z.infer<
  typeof GlobalCoordReadHistoryArgsSchema
>;

export const GlobalCoordListMemberTemplatesArgsSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  kind: z.enum(["bot", "human", "all"]).optional(),
  category: z.string().trim().min(1).max(80).optional(),
});
export type GlobalCoordListMemberTemplatesArgs = z.infer<
  typeof GlobalCoordListMemberTemplatesArgsSchema
>;

export const GlobalCoordMemberAvatarOverrideSchema = z.object({
  presetId: z.string().trim().min(1).max(80).optional(),
  emoji: z.string().trim().min(1).max(16).optional(),
  color: z.string().trim().min(1).max(32).optional(),
});
export type GlobalCoordMemberAvatarOverride = z.infer<
  typeof GlobalCoordMemberAvatarOverrideSchema
>;

export const GlobalCoordAddProjectMemberArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  templateIdOrSlug: z.string().trim().min(1).max(120),
  displayName: z.string().trim().min(1).max(80).optional(),
  title: z.string().trim().min(1).max(80).optional(),
  orgRole: z.enum(["director", "lead", "member"]).optional(),
  reportsToMemberId: z.string().trim().min(1).optional(),
  avatar: GlobalCoordMemberAvatarOverrideSchema.optional(),
});
export type GlobalCoordAddProjectMemberArgs = z.infer<
  typeof GlobalCoordAddProjectMemberArgsSchema
>;

export const GlobalCoordBootstrapTeamArgsSchema = z
  .object({
    projectId: z.string().trim().min(1),
    orgTemplateSlug: z.string().trim().min(1).max(120).optional(),
    members: z
      .array(
        GlobalCoordAddProjectMemberArgsSchema.omit({ projectId: true }),
      )
      .max(20)
      .optional(),
  })
  .refine(
    (val) =>
      Boolean(val.orgTemplateSlug?.trim()) ||
      (Array.isArray(val.members) && val.members.length > 0),
    {
      message: "Must specify orgTemplateSlug or non-empty members list",
    },
  );
export type GlobalCoordBootstrapTeamArgs = z.infer<
  typeof GlobalCoordBootstrapTeamArgsSchema
>;
