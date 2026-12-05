import { z } from "zod";
import {
  ArtifactKindSchema,
  BlockerCategorySchema,
  GateOnApproveSchema,
  GateTypeSchema,
  LockScopeSchema,
  McpToolName,
  RunStatusSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  TaskTypeSchema,
  WorkspaceModeSchema,
} from "./enums.js";

/** 所有 MCP 工具共用的可选 runId 字段（缺省由 Runner/MCP 从 STUDIO_RUN_ID 注入） */
const baseRunIdField = {
  runId: z.string().min(1).optional(),
};

/** 13 个 studio-mcp 工具输入参数校验 Schema */
export const McpToolInputSchemas = {
  studio_get_task_context: z.object({
    ...baseRunIdField,
    includeParent: z.boolean().default(true),
    includeArtifacts: z.boolean().default(true),
  }),

  studio_update_progress: z.object({
    ...baseRunIdField,
    progressPct: z.number().int().min(0).max(100),
    summary: z.string().min(1),
    phase: z.string().min(1).optional(),
  }),

  studio_create_subtask: z.object({
    ...baseRunIdField,
    title: z.string().min(1),
    description: z.string().default(""),
    acceptanceCriteria: z.string().default(""),
    taskType: TaskTypeSchema.default("code"),
    priority: TaskPrioritySchema.default("p2"),
    roleSlug: z.string().min(1).optional(),
    assigneeMemberId: z.string().min(1).optional(),
    parentTaskId: z.string().min(1).optional(),
    dependsOnTaskIds: z.array(z.string().min(1)).default([]),
    workspaceMode: WorkspaceModeSchema.default("inherit"),
    requiredLocks: z.array(z.string().min(1)).default([]),
    requireFinalGate: z.boolean().default(false),
  }),

  studio_list_subtasks: z.object({
    ...baseRunIdField,
    parentTaskId: z.string().min(1).optional(),
    status: TaskStatusSchema.optional(),
  }),

  studio_complete_task: z.object({
    ...baseRunIdField,
    summaryMd: z.string().min(1),
    artifactIds: z.array(z.string().min(1)).default([]),
    handoffToChildren: z.boolean().default(false),
  }),

  studio_fail_task: z.object({
    ...baseRunIdField,
    reasonCode: z.string().min(1),
    detailMd: z.string().min(1),
  }),

  studio_ask_member: z
    .object({
      ...baseRunIdField,
      targetMemberId: z.string().min(1).optional(),
      roleSlug: z.string().min(1).optional(),
      targetTaskId: z.string().min(1).optional(),
      subject: z.string().min(1),
      questionMd: z.string().min(1),
      blocking: z.boolean().default(true),
      turnPairId: z.string().min(1).optional(),
    })
    .refine(
      (data) =>
        Boolean(data.targetMemberId || data.roleSlug || data.targetTaskId),
      {
        message: "必须指定 targetMemberId、roleSlug 或 targetTaskId 之一",
      }
    ),

  studio_reply_message: z.object({
    ...baseRunIdField,
    messageId: z.string().min(1),
    replyMd: z.string().min(1),
    artifactIds: z.array(z.string().min(1)).default([]),
  }),

  studio_report_blocker: z.object({
    ...baseRunIdField,
    category: BlockerCategorySchema,
    title: z.string().min(1),
    detailMd: z.string().min(1),
    suggestedOptions: z.array(z.string().min(1)).default([]),
    ownerMemberId: z.string().min(1).optional(),
  }),

  studio_request_gate: z.object({
    ...baseRunIdField,
    gateType: GateTypeSchema,
    onApprove: GateOnApproveSchema,
    title: z.string().min(1),
    summaryMd: z.string().min(1),
    artifactIds: z.array(z.string().min(1)),
    reviewerMemberId: z.string().min(1).optional(),
    interactiveSchema: z.record(z.unknown()).optional(),
  }),

  studio_acquire_lock: z.object({
    ...baseRunIdField,
    scope: LockScopeSchema,
    resourceName: z.string().min(1),
    inlineWaitSec: z.number().int().min(0).max(30).default(15),
    reason: z.string().min(1).optional(),
  }),

  studio_release_lock: z.object({
    ...baseRunIdField,
    scope: LockScopeSchema,
    resourceName: z.string().min(1),
    leaseToken: z.string().min(1),
  }),

  studio_upload_artifact: z.object({
    ...baseRunIdField,
    name: z.string().min(1),
    kind: ArtifactKindSchema,
    localPath: z.string().min(1).optional(),
    entryFile: z.string().min(1).optional(),
    pin: z.boolean().default(false),
    metadata: z.record(z.unknown()).optional(),
    url: z.string().url().optional(),
  }),
} as const satisfies Record<McpToolName, z.ZodTypeAny>;

/** 13 个 studio-mcp 工具输出响应 Schema */
export const McpToolOutputSchemas = {
  studio_get_task_context: z.object({
    task: z.record(z.unknown()),
    project: z.record(z.unknown()),
    parentTask: z.record(z.unknown()).nullable(),
    upstreamArtifacts: z.array(z.record(z.unknown())),
    openFeedback: z.array(z.record(z.unknown())),
  }),

  studio_update_progress: z.object({
    ok: z.literal(true),
    taskId: z.string(),
    progressPct: z.number().int().min(0).max(100),
  }),

  studio_create_subtask: z.object({
    taskId: z.string(),
    status: TaskStatusSchema,
    assigneeMemberId: z.string().nullable(),
  }),

  studio_list_subtasks: z.object({
    tasks: z.array(z.record(z.unknown())),
  }),

  studio_complete_task: z.object({
    ok: z.literal(true),
    taskId: z.string(),
    taskStatus: TaskStatusSchema,
    runStatus: RunStatusSchema,
  }),

  studio_fail_task: z.object({
    ok: z.literal(true),
    taskId: z.string(),
    blockerId: z.string(),
    taskStatus: TaskStatusSchema,
  }),

  studio_ask_member: z.object({
    status: z.enum(["dispatched", "escalated"]),
    messageId: z.string().optional(),
    blockerId: z.string().optional(),
    turnCount: z.number().int().nonnegative(),
  }),

  studio_reply_message: z.object({
    ok: z.literal(true),
    replyMessageId: z.string(),
    wokeRunId: z.string().nullable(),
  }),

  studio_report_blocker: z.object({
    ok: z.literal(true),
    blockerId: z.string(),
    taskStatus: TaskStatusSchema,
  }),

  studio_request_gate: z.object({
    ok: z.literal(true),
    gateId: z.string(),
    taskStatus: TaskStatusSchema,
  }),

  studio_acquire_lock: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("acquired"),
      lockKey: z.string(),
      leaseToken: z.string(),
      leaseExpiresAt: z.number().int(),
    }),
    z.object({
      status: z.literal("queued"),
      lockKey: z.string(),
      ticketId: z.string(),
      position: z.number().int().positive(),
    }),
  ]),

  studio_release_lock: z.object({
    ok: z.literal(true),
    lockKey: z.string(),
    grantedNextRunIds: z.array(z.string()),
  }),

  studio_upload_artifact: z.object({
    ok: z.literal(true),
    artifactId: z.string(),
    kind: ArtifactKindSchema,
    thumbnailReady: z.boolean().optional(),
  }),
} as const satisfies Record<McpToolName, z.ZodTypeAny>;

export type McpToolInputMap = {
  [K in McpToolName]: z.infer<(typeof McpToolInputSchemas)[K]>;
};

export type McpToolOutputMap = {
  [K in McpToolName]: z.infer<(typeof McpToolOutputSchemas)[K]>;
};
