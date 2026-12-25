import { z } from "zod";
import {
  DispatchActivityIdSchema,
  DispatchDecisionRecordSchema,
} from "./capability-dispatch.js";

/** 模型来源分类 */
export const ExecutionModelSourceSchema = z.enum([
  "explicit",
  "task_type_rule",
  "tier_config",
  "worker_default",
  "thread_override",
  "studio_setting",
  "runtime_detected",
  "executor_default",
  "activity_preferred",
  "capability_pool_ladder",
  "tier_upward_borrow",
  "auto_scored_catalog",
  "model_pool_dispatch",
  "pool_upward_borrow",
]);
export type ExecutionModelSource = z.infer<typeof ExecutionModelSourceSchema>;

/** 协作网节点类型 */
export const ExecutionTraceNodeKindSchema = z.enum([
  "user",
  "coordinator",
  "worker",
]);
export type ExecutionTraceNodeKind = z.infer<typeof ExecutionTraceNodeKindSchema>;

/** 协作关系边类型 */
export const ExecutionTraceEdgeKindSchema = z.enum([
  "request",
  "dispatch",
  "dependency",
  "question",
  "steer",
  "handoff",
  "consult",
  "review",
  "delegate",
  "report",
  "outcome",
]);
export type ExecutionTraceEdgeKind = z.infer<typeof ExecutionTraceEdgeKindSchema>;

/** 执行轨迹步骤类型 */
export const ExecutionTraceStepKindSchema = z.enum([
  "user_request",
  "coordinator_plan_start",
  "coordinator_plan_done",
  "coordinator_handoff",
  "worker_queued",
  "worker_started",
  "worker_question",
  "decision_resolved",
  "worker_steer",
  "worker_handoff",
  "worker_consult",
  "worker_review",
  "worker_delegate",
  "watchdog_probe",
  "gate_checked",
  "worker_auto_heal",
  "worker_retry",
  "worker_completed",
  "worker_failed",
  "worker_stopped",
  "inbox_message",
  "outcome_synthesized",
]);
export type ExecutionTraceStepKind = z.infer<typeof ExecutionTraceStepKindSchema>;

/** 调度批次摘要 */
export const ExecutionTraceBatchSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  createdAt: z.number().int(),
  totalJobs: z.number().int().nonnegative(),
  doneJobs: z.number().int().nonnegative(),
  failedJobs: z.number().int().nonnegative(),
  activeJobs: z.number().int().nonnegative(),
  dispatcherAgent: z.string().min(1),
  dispatcherModelLabel: z.string().min(1),
});
export type ExecutionTraceBatchSummary = z.infer<
  typeof ExecutionTraceBatchSummarySchema
>;

/** 协作网络节点 */
export const ExecutionTraceNodeSchema = z.object({
  id: z.string().min(1),
  kind: ExecutionTraceNodeKindSchema,
  label: z.string().min(1),
  roleLabel: z.string().min(1),
  jobId: z.string().nullable().default(null),
  taskTitle: z.string().nullable().default(null),
  agentId: z.string().min(1),
  modelId: z.string().nullable().default(null),
  effectiveModelLabel: z.string().min(1),
  modelTier: z.string().nullable().default(null),
  modelEffort: z.string().nullable().optional(),
  activityId: DispatchActivityIdSchema.nullable().optional(),
  dispatchDecision: DispatchDecisionRecordSchema.nullable().optional(),
  modelSource: ExecutionModelSourceSchema,
  worktreeMode: z.string().nullable().default(null),
  status: z.string().min(1),
  attemptNo: z.number().int().positive().nullable().default(null),
  dependsOnJobIds: z.array(z.string()).default([]),
  startedAt: z.number().int().nullable().default(null),
  finishedAt: z.number().int().nullable().default(null),
  durationMs: z.number().int().nonnegative().nullable().default(null),
  deliverablesCount: z.number().int().nonnegative().default(0),
  costUsd: z.number().nonnegative().default(0),
});
export type ExecutionTraceNode = z.infer<typeof ExecutionTraceNodeSchema>;

/** 协作网络有向边 */
export const ExecutionTraceEdgeSchema = z.object({
  id: z.string().min(1),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  kind: ExecutionTraceEdgeKindSchema,
  label: z.string().min(1),
  count: z.number().int().positive(),
  status: z.string().min(1),
  latestSummary: z.string().default(""),
  latestTimestamp: z.number().int().nullable().default(null),
});
export type ExecutionTraceEdge = z.infer<typeof ExecutionTraceEdgeSchema>;

/** 时间顺序执行步骤 */
export const ExecutionTraceStepSchema = z.object({
  id: z.string().min(1),
  seq: z.number().int().positive(),
  timestamp: z.number().int(),
  kind: ExecutionTraceStepKindSchema,
  source: z.enum(["persisted", "orca_inbox", "synthesized"]),
  capsuleMessageId: z.string().nullable().default(null),
  jobId: z.string().nullable().default(null),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().nullable().default(null),
  actorRole: z.string().min(1),
  agentId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  effectiveModelLabel: z.string().nullable().default(null),
  modelTier: z.string().nullable().default(null),
  title: z.string().min(1),
  detailMd: z.string().default(""),
  status: z.string().min(1),
});
export type ExecutionTraceStep = z.infer<typeof ExecutionTraceStepSchema>;

/** 主代理与子代理元信息 */
export const ExecutionTraceCoordinatorMetaSchema = z.object({
  agentId: z.string().min(1),
  modelId: z.string().nullable().default(null),
  effectiveModelLabel: z.string().min(1),
  modelSource: ExecutionModelSourceSchema,
  status: z.string().min(1),
});
export type ExecutionTraceCoordinatorMeta = z.infer<
  typeof ExecutionTraceCoordinatorMetaSchema
>;

/** 项目执行轨迹与协作关系网络完整视图 */
export const ProjectExecutionTraceSchema = z.object({
  projectId: z.string().min(1),
  selectedBatchId: z.string().nullable().default(null),
  coordinator: ExecutionTraceCoordinatorMetaSchema,
  batches: z.array(ExecutionTraceBatchSummarySchema),
  nodes: z.array(ExecutionTraceNodeSchema),
  edges: z.array(ExecutionTraceEdgeSchema),
  steps: z.array(ExecutionTraceStepSchema),
});
export type ProjectExecutionTrace = z.infer<typeof ProjectExecutionTraceSchema>;
