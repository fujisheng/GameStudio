import { z } from "zod";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  ChatQuoteSchema,
} from "./chat-quotes.js";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  DispatchAttachmentSchema,
} from "./dispatch-attachments.js";
import { ExecutionTelemetrySchema } from "./execution-telemetry.js";
import { SchedulingErrorCategorySchema } from "./scheduling-errors.js";
import { WorkspaceModeV2Schema } from "./workspace-policy.js";

/** Worker 实时对话流条目类型 */
export const WorkerStreamEntryKindSchema = z.enum([
  "user_prompt",
  "assistant_message",
  "thinking",
  "tool_call",
  "progress_report",
  "system_event",
]);
export type WorkerStreamEntryKind = z.infer<typeof WorkerStreamEntryKindSchema>;

/** Worker 实时对话流角色 */
export const WorkerStreamRoleSchema = z.enum(["user", "assistant", "system"]);
export type WorkerStreamRole = z.infer<typeof WorkerStreamRoleSchema>;

/** 制作人直发消息的投递状态 */
export const WorkerStreamDeliveryStatusSchema = z.enum([
  "queued",
  "delivered",
  "read",
  "failed",
]);
export type WorkerStreamDeliveryStatus = z.infer<
  typeof WorkerStreamDeliveryStatusSchema
>;

/** 工具调用执行状态 */
export const WorkerToolCallStatusSchema = z.enum([
  "running",
  "completed",
  "failed",
]);
export type WorkerToolCallStatus = z.infer<typeof WorkerToolCallStatusSchema>;

/** Worker 运行时实时阶段 */
export const WorkerLivePhaseSchema = z.enum([
  "initializing",
  "thinking",
  "tool_running",
  "responding",
  "waiting_human",
]);
export type WorkerLivePhaseProtocol = z.infer<typeof WorkerLivePhaseSchema>;

/** Worker 实时活动快照 */
export const WorkerLiveActivityProtocolSchema = z.object({
  phase: WorkerLivePhaseSchema,
  currentToolTitle: z.string().nullable().default(null),
  lastEventAt: z.number().int(),
  phaseStartedAt: z.number().int(),
  toolCallCount: z.number().int().nonnegative().default(0),
  consecutiveFailureStreak: z.number().int().nonnegative().default(0),
});
export type WorkerLiveActivityProtocol = z.infer<
  typeof WorkerLiveActivityProtocolSchema
>;

/** 单条 Worker 对话/输出流结构化记录 */
export const WorkerStreamEntrySchema = z.object({
  id: z.string().min(1),
  ticketId: z.string().min(1),
  assignmentId: z.string().nullable().default(null),
  seq: z.number().int().positive(),
  role: WorkerStreamRoleSchema,
  kind: WorkerStreamEntryKindSchema,
  subject: z.string().default("message"),
  body: z.string().default(""),
  toolCallId: z.string().nullable().optional(),
  toolTitle: z.string().nullable().optional(),
  toolKind: z.string().nullable().optional(),
  toolStatus: WorkerToolCallStatusSchema.nullable().optional(),
  toolInputSummary: z.string().nullable().optional(),
  toolDurationMs: z.number().int().nonnegative().nullable().optional(),
  toolOutputPreview: z.string().nullable().optional(),
  deliveryStatus: WorkerStreamDeliveryStatusSchema.nullable().optional(),
  triggerId: z.string().nullable().optional(),
  quotes: z.array(ChatQuoteSchema).optional(),
  attachments: z.array(DispatchAttachmentSchema).optional(),
  streaming: z.boolean().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type WorkerStreamEntry = z.infer<typeof WorkerStreamEntrySchema>;

/** Worker 会话发送能力模式 */
export const WorkerSendModeSchema = z.enum([
  "live",
  "merge_blocked",
  "reopen_session",
  "readonly",
]);
export type WorkerSendMode = z.infer<typeof WorkerSendModeSchema>;

/** 任务关联的单个 Worker 实例摘要 */
export const WorkerSessionSummarySchema = z.object({
  assignmentId: z.string().min(1),
  ticketId: z.string().min(1),
  attemptNo: z.number().int().positive(),
  role: z.enum(["worker", "integrator"]),
  roleLabel: z.string().min(1),
  taskTitle: z.string().min(1),
  providerId: z.string().min(1),
  modelId: z.string().nullable().default(null),
  modelEffort: z.string().nullable().optional(),
  effectiveModelLabel: z.string().min(1),
  driverSessionId: z.string().nullable().default(null),
  status: z.enum([
    "pending",
    "running",
    "completed",
    "failed",
    "interrupted",
    "stopped",
  ]),
  ticketStatus: z.string().min(1),
  isActive: z.boolean(),
  canSendMessage: z.boolean(),
  sendMode: WorkerSendModeSchema.optional(),
  liveActivity: WorkerLiveActivityProtocolSchema.nullable().default(null),
  worktreeMode: z.string().default("isolated_worktree"),
  workspaceMode: WorkspaceModeV2Schema.nullable().optional(),
  branchName: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  errorCategory: SchedulingErrorCategorySchema.nullable().optional(),
  errorSummary: z.string().max(500).nullable().optional(),
  telemetry: ExecutionTelemetrySchema.nullable().optional(),
  startedAt: z.number().int().nullable().default(null),
  endedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int(),
  /** Logical continuation lineage: raw assignment IDs merged into this continuous session. */
  mergedAssignmentIds: z.array(z.string().min(1)).optional(),
  /** Number of seamless restart hot-resumes collapsed into this logical session. */
  resumedCount: z.number().int().nonnegative().optional(),
});
export type WorkerSessionSummary = z.infer<typeof WorkerSessionSummarySchema>;

/** 向运行中 Worker 直接发送会话消息请求体 */
export const SendWorkerMessageSchema = z
  .object({
    message: z.string().max(4000).optional().default(""),
    interrupt: z.boolean().optional().default(false),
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
    message: data.message.trim(),
    interrupt: data.interrupt,
    attachmentIds: Array.from(new Set(data.attachmentIds)),
    ...(data.quotes.length > 0 ? { quotes: data.quotes } : {}),
  }))
  .refine(
    (data) =>
      data.message.length > 0 ||
      data.attachmentIds.length > 0 ||
      Boolean(data.quotes?.some((q) => Boolean(q.note?.trim()))),
    {
      message: "消息内容不能为空",
      path: ["message"],
    },
  );
export type SendWorkerMessageInput = z.infer<typeof SendWorkerMessageSchema>;

/** 查询 Worker 实时对话与输出流参数 */
export const GetWorkerLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(10).max(400).optional().default(120),
  raw: z.union([z.string(), z.boolean()]).optional(),
  assignmentId: z.string().trim().min(1).optional(),
});
export type GetWorkerLogsQuery = z.infer<typeof GetWorkerLogsQuerySchema>;
