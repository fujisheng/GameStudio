import { z } from "zod";
import {
  SchedulingErrorCategorySchema,
  type SchedulingErrorCategory,
} from "./scheduling-errors.js";
import {
  WorkspaceModeV2Schema,
  type WorkspaceModeV2,
} from "./workspace-policy.js";

/**
 * Pure leaf module defining the 18-phase execution telemetry state machine,
 * recovery actions, checkout progress, model degradation notices, and
 * unified active/waiting/terminal bucket helpers.
 *
 * Imports ONLY `zod`, `./scheduling-errors.js`, and `./workspace-policy.js`.
 */

export const ExecutionWorkspaceModeSchema = WorkspaceModeV2Schema;
export type ExecutionWorkspaceMode = WorkspaceModeV2;
export type ExecutionErrorCategory = SchedulingErrorCategory;

export const ExecutionPhaseSchema = z.enum([
  "waiting_schedule",
  "waiting_executor",
  "checking_environment",
  "verifying_auth",
  "analyzing_scope",
  "preparing_workspace",
  "checking_out_files",
  "downloading_lfs",
  "starting_cli",
  "creating_session",
  "executing",
  "waiting_model",
  "waiting_user_approval",
  "waiting_auth_recovery",
  "waiting_auto_retry",
  "failed",
  "completed",
  "canceled",
]);
export type ExecutionPhase = z.infer<typeof ExecutionPhaseSchema>;

export const ExecutionPhaseBucketSchema = z.enum([
  "queued_waiting",
  "preparing",
  "executing",
  "attention",
  "terminal",
]);
export type ExecutionPhaseBucket = z.infer<typeof ExecutionPhaseBucketSchema>;

export const ExecutionPhaseToneSchema = z.enum([
  "neutral",
  "accent",
  "success",
  "warning",
  "danger",
]);
export type ExecutionPhaseTone = z.infer<typeof ExecutionPhaseToneSchema>;

export interface ExecutionPhaseMeta {
  labelZh: string;
  shortLabelZh: string;
  bucket: ExecutionPhaseBucket;
  tone: ExecutionPhaseTone;
  pulse: boolean;
}

export const EXECUTION_PHASE_META: Readonly<
  Record<ExecutionPhase, ExecutionPhaseMeta>
> = {
  waiting_schedule: {
    labelZh: "等待调度",
    shortLabelZh: "排队中",
    bucket: "queued_waiting",
    tone: "neutral",
    pulse: false,
  },
  waiting_executor: {
    labelZh: "等待可用执行器",
    shortLabelZh: "等执行器",
    bucket: "queued_waiting",
    tone: "neutral",
    pulse: false,
  },
  checking_environment: {
    labelZh: "正在检查运行环境",
    shortLabelZh: "检查环境",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  verifying_auth: {
    labelZh: "正在验证认证",
    shortLabelZh: "验证认证",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  analyzing_scope: {
    labelZh: "正在分析项目范围",
    shortLabelZh: "分析范围",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  preparing_workspace: {
    labelZh: "正在准备工作区",
    shortLabelZh: "准备工作区",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  checking_out_files: {
    labelZh: "正在检出文件",
    shortLabelZh: "检出中",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  downloading_lfs: {
    labelZh: "正在下载 LFS 资源",
    shortLabelZh: "下载 LFS",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  starting_cli: {
    labelZh: "正在启动 CLI",
    shortLabelZh: "启动 CLI",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  creating_session: {
    labelZh: "正在建立 Agent 会话",
    shortLabelZh: "建立会话",
    bucket: "preparing",
    tone: "accent",
    pulse: true,
  },
  executing: {
    labelZh: "正在执行任务",
    shortLabelZh: "执行中",
    bucket: "executing",
    tone: "success",
    pulse: true,
  },
  waiting_model: {
    labelZh: "正在等待模型响应",
    shortLabelZh: "等待模型",
    bucket: "executing",
    tone: "success",
    pulse: true,
  },
  waiting_user_approval: {
    labelZh: "正在等待用户授权",
    shortLabelZh: "待确认",
    bucket: "attention",
    tone: "warning",
    pulse: false,
  },
  waiting_auth_recovery: {
    labelZh: "正在等待认证恢复",
    shortLabelZh: "待恢复认证",
    bucket: "attention",
    tone: "warning",
    pulse: false,
  },
  waiting_auto_retry: {
    labelZh: "等待自动重试",
    shortLabelZh: "等待重试",
    bucket: "queued_waiting",
    tone: "warning",
    pulse: false,
  },
  failed: {
    labelZh: "执行失败",
    shortLabelZh: "已失败",
    bucket: "terminal",
    tone: "danger",
    pulse: false,
  },
  completed: {
    labelZh: "已完成",
    shortLabelZh: "已完成",
    bucket: "terminal",
    tone: "success",
    pulse: false,
  },
  canceled: {
    labelZh: "已取消",
    shortLabelZh: "已取消",
    bucket: "terminal",
    tone: "neutral",
    pulse: false,
  },
};

export const ExecutionRecoveryActionKindSchema = z.enum([
  "reauthenticate_and_resume",
  "open_model_settings",
  "retry_now",
  "upgrade_workspace",
  "switch_model_handoff",
  "open_cli_diagnostics",
  "approve_or_reply",
  "stop_ticket",
]);
export type ExecutionRecoveryActionKind = z.infer<
  typeof ExecutionRecoveryActionKindSchema
>;

export const ExecutionRecoveryActionSchema = z.object({
  kind: ExecutionRecoveryActionKindSchema,
  label: z.string().min(1).max(32),
  primary: z.boolean().default(false),
  targetWorkspaceMode: WorkspaceModeV2Schema.optional(),
  providerId: z.string().optional(),
  modelId: z.string().optional(),
});
export type ExecutionRecoveryAction = z.infer<
  typeof ExecutionRecoveryActionSchema
>;

export const CheckoutProgressSchema = z.object({
  checkedOutFiles: z.number().int().nonnegative().default(0),
  totalFiles: z.number().int().nonnegative().nullable().default(null),
  bytesProcessed: z.number().int().nonnegative().default(0),
  totalBytes: z.number().int().nonnegative().nullable().default(null),
  lfsFilesDownloaded: z.number().int().nonnegative().default(0),
  lfsTotalFiles: z.number().int().nonnegative().nullable().default(null),
  currentPath: z.string().max(260).nullable().optional(),
  percent: z.number().min(0).max(100).nullable().default(null),
});
export type CheckoutProgress = z.infer<typeof CheckoutProgressSchema>;

export const ModelDegradationNoticeSchema = z.object({
  requestedProviderId: z.string().min(1),
  requestedModelId: z.string().nullable().default(null),
  effectiveProviderId: z.string().min(1),
  effectiveModelId: z.string().nullable().default(null),
  reasonCode: z.string().min(1),
  reasonSummary: z.string().min(1).max(300),
  capabilityLoss: z.array(z.string()).default(() => []),
});
export type ModelDegradationNotice = z.infer<
  typeof ModelDegradationNoticeSchema
>;

export const ExecutionAssigneeDisplaySchema = z.object({
  kind: z.enum(["member", "delegated_worker", "unassigned"]),
  memberId: z.string().nullable().default(null),
  displayName: z.string().min(1),
  roleLabel: z.string().nullable().default(null),
  executorLabel: z.string().nullable().default(null),
});
export type ExecutionAssigneeDisplay = z.infer<
  typeof ExecutionAssigneeDisplaySchema
>;

export const ExecutionTelemetrySchema = z.object({
  phase: ExecutionPhaseSchema,
  phaseStartedAt: z.number().int().nonnegative(),
  startedAt: z.number().int().nonnegative().nullable().default(null),
  elapsedMs: z.number().int().nonnegative().default(0),
  workerId: z.string().min(1).nullable().default(null),
  workerName: z.string().nullable().default(null),
  assigneeDisplay: ExecutionAssigneeDisplaySchema.nullable().default(null),
  executorId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  modelEffort: z.string().nullable().default(null),
  effectiveModelLabel: z.string().nullable().default(null),
  degradedFrom: ModelDegradationNoticeSchema.nullable().default(null),
  workspaceMode: WorkspaceModeV2Schema.nullable().default(null),
  workspacePath: z.string().nullable().default(null),
  branchName: z.string().nullable().default(null),
  checkoutProgress: CheckoutProgressSchema.nullable().default(null),
  lastActivityAt: z.number().int().nonnegative().nullable().default(null),
  lastActivitySummary: z.string().max(240).nullable().default(null),
  waitingReason: z.string().max(300).nullable().default(null),
  errorCategory: SchedulingErrorCategorySchema.nullable().default(null),
  errorSummary: z.string().max(500).nullable().default(null),
  recoveryActions: z
    .array(ExecutionRecoveryActionSchema)
    .max(4)
    .default(() => []),
  nextRetryAt: z.number().int().nonnegative().nullable().default(null),
  attemptNo: z.number().int().positive().default(1),
  maxAttempts: z.number().int().positive().nullable().default(null),
  updatedAt: z.number().int().nonnegative(),
});
export type ExecutionTelemetry = z.infer<typeof ExecutionTelemetrySchema>;

export const PREPARING_EXECUTION_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "checking_environment",
  "verifying_auth",
  "analyzing_scope",
  "preparing_workspace",
  "checking_out_files",
  "downloading_lfs",
  "starting_cli",
  "creating_session",
]);

export const WORKING_EXECUTION_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "executing",
  "waiting_model",
]);

export const QUEUED_OR_WAITING_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "waiting_schedule",
  "waiting_executor",
  "waiting_user_approval",
  "waiting_auth_recovery",
  "waiting_auto_retry",
]);

export const ATTENTION_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "waiting_user_approval",
  "waiting_auth_recovery",
  "failed",
]);

export const TERMINAL_EXECUTION_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "failed",
  "completed",
  "canceled",
]);

export function isPreparingPhase(phase: ExecutionPhase): boolean {
  return PREPARING_EXECUTION_PHASES.has(phase);
}

export function isAgentWorkingPhase(phase: ExecutionPhase): boolean {
  return WORKING_EXECUTION_PHASES.has(phase);
}

/** True only when resources are actively preparing or executing (never queued/waiting/blocked/terminal). */
export function isActivelyExecutingPhase(phase: ExecutionPhase): boolean {
  return (
    PREPARING_EXECUTION_PHASES.has(phase) || WORKING_EXECUTION_PHASES.has(phase)
  );
}

export function isQueuedOrWaitingPhase(phase: ExecutionPhase): boolean {
  return QUEUED_OR_WAITING_PHASES.has(phase);
}

export function isAttentionPhase(phase: ExecutionPhase): boolean {
  return ATTENTION_PHASES.has(phase);
}

export function isTerminalExecutionPhase(phase: ExecutionPhase): boolean {
  return TERMINAL_EXECUTION_PHASES.has(phase);
}

const LEGACY_AUTH_RECOVERY_RE =
  /ACP\s+error\s*\(\s*-32000\s*\)|-32000|auth_required|auth_failed|authentication\s+required|provider\s+authentication|invalid_api_key|credential_expired/i;

export interface DeriveExecutionPhaseFromLegacyInput {
  telemetry?: { phase?: ExecutionPhase | string | null } | null;
  telemetryPhase?: ExecutionPhase | string | null;
  ticketStatus?: string | null;
  jobStatus?: string | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  liveActivity?: { phase?: string | null } | null;
  liveActivityPhase?: string | null;
  errorCategory?: string | null;
}

/**
 * Deterministically maps legacy ticket/job/recovery/activity fields to an
 * 18-phase `ExecutionPhase`, never inflating `queued` into actively running.
 */
export function deriveExecutionPhaseFromLegacy(
  input: DeriveExecutionPhaseFromLegacyInput,
): ExecutionPhase {
  const ticketStatus = (input.ticketStatus ?? "").trim().toLowerCase();
  const jobStatus = (input.jobStatus ?? "").trim().toLowerCase();

  // Terminal ticket/job statuses are authoritative and must never be inverted by stale telemetry
  if (ticketStatus === "merged" || jobStatus === "done") {
    return "completed";
  }
  if (
    ticketStatus === "stopped" ||
    ticketStatus === "canceled" ||
    ticketStatus === "cancelled" ||
    jobStatus === "stopped" ||
    jobStatus === "canceled" ||
    jobStatus === "cancelled"
  ) {
    return "canceled";
  }
  if (ticketStatus === "failed" || jobStatus === "failed") {
    return "failed";
  }

  const rawPhase = input.telemetry?.phase ?? input.telemetryPhase;
  if (rawPhase) {
    const parsed = ExecutionPhaseSchema.safeParse(rawPhase);
    if (parsed.success) return parsed.data;
  }

  const recoveryState = (input.recoveryState ?? "").trim().toLowerCase();
  const livePhase = (input.liveActivity?.phase ?? input.liveActivityPhase ?? "")
    .trim()
    .toLowerCase();
  const errorCategory = (input.errorCategory ?? "").trim().toLowerCase();
  const reasonText = `${input.retainedReason ?? ""} ${input.lastError ?? ""}`;

  if (
    errorCategory === "auth_failed" ||
    errorCategory === "credential_expired" ||
    (recoveryState === "waiting_network" &&
      LEGACY_AUTH_RECOVERY_RE.test(reasonText)) ||
    recoveryState === "waiting_auth" ||
    recoveryState === "waiting_auth_recovery" ||
    (ticketStatus === "blocked" && LEGACY_AUTH_RECOVERY_RE.test(reasonText))
  ) {
    return "waiting_auth_recovery";
  }
  if (recoveryState === "auto_retrying" || recoveryState === "waiting_network") {
    return "waiting_auto_retry";
  }
  if (
    ticketStatus === "waiting_human" ||
    ticketStatus === "merge_blocked" ||
    jobStatus === "needs_input"
  ) {
    return "waiting_user_approval";
  }
  if (
    ticketStatus === "running" ||
    ticketStatus === "ready_to_merge" ||
    ticketStatus === "merging" ||
    jobStatus === "running"
  ) {
    if (livePhase === "initializing") return "creating_session";
    if (livePhase === "thinking" || livePhase === "responding") {
      return "waiting_model";
    }
    return "executing";
  }
  if (ticketStatus === "starting" || jobStatus === "starting") {
    return "starting_cli";
  }
  return "waiting_schedule";
}

export interface ExecutionBucketCounts {
  total: number;
  running: number;
  preparing: number;
  executing: number;
  queued: number;
  waitingAuth: number;
  waitingApproval: number;
  retrying: number;
  failed: number;
  completed: number;
  canceled: number;
  attention: number;
}

/**
 * Single source-of-truth aggregator over `ExecutionPhase` values (or objects
 * carrying a `phase`).
 */
export function countExecutionBuckets(
  items: ReadonlyArray<ExecutionPhase | { phase: ExecutionPhase }>,
): ExecutionBucketCounts {
  const counts: ExecutionBucketCounts = {
    total: 0,
    running: 0,
    preparing: 0,
    executing: 0,
    queued: 0,
    waitingAuth: 0,
    waitingApproval: 0,
    retrying: 0,
    failed: 0,
    completed: 0,
    canceled: 0,
    attention: 0,
  };

  for (const item of items) {
    const phase = typeof item === "string" ? item : item.phase;
    counts.total += 1;

    if (isPreparingPhase(phase)) {
      counts.preparing += 1;
      counts.running += 1;
    } else if (isAgentWorkingPhase(phase)) {
      counts.executing += 1;
      counts.running += 1;
    } else if (phase === "waiting_schedule" || phase === "waiting_executor") {
      counts.queued += 1;
    } else if (phase === "waiting_auto_retry") {
      counts.retrying += 1;
    } else if (phase === "waiting_auth_recovery") {
      counts.waitingAuth += 1;
    } else if (phase === "waiting_user_approval") {
      counts.waitingApproval += 1;
    } else if (phase === "failed") {
      counts.failed += 1;
    } else if (phase === "completed") {
      counts.completed += 1;
    } else if (phase === "canceled") {
      counts.canceled += 1;
    }

    if (isAttentionPhase(phase)) {
      counts.attention += 1;
    }
  }

  return counts;
}
