import { z } from "zod";
import type { TaskStatus } from "./enums.js";

/** 任务看板删除/清理模式：软删除归档（默认、可撤销恢复）或彻底删除 */
export const TaskBoardDeleteModeSchema = z.enum(["archive", "permanent"]);
export type TaskBoardDeleteMode = z.infer<typeof TaskBoardDeleteModeSchema>;

/** 单条任务清理/归档/删除请求体或查询参数 */
export const ArchiveBoardItemSchema = z.object({
  mode: TaskBoardDeleteModeSchema.default("archive"),
  reason: z.string().trim().max(300).optional(),
});
export type ArchiveBoardItemInput = z.infer<typeof ArchiveBoardItemSchema>;

/** 批量清理任务看板条目请求体 */
export const BatchCleanupBoardItemsSchema = z
  .object({
    jobIds: z.array(z.string().trim().min(1).max(200)).max(200).optional().default([]),
    dagTaskIds: z.array(z.string().trim().min(1).max(200)).max(200).optional().default([]),
    workItemIds: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
    mode: TaskBoardDeleteModeSchema.default("archive"),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.jobIds.length + v.dagTaskIds.length + (v.workItemIds?.length ?? 0) > 0, {
    message: "请至少选择一个需要清理的任务",
    path: ["jobIds"],
  });
export type BatchCleanupBoardItemsInput = z.infer<
  typeof BatchCleanupBoardItemsSchema
>;

/** 批量恢复已归档看板条目请求体（用于撤销/回收站恢复） */
export const RestoreBoardItemsSchema = z
  .object({
    jobIds: z.array(z.string().trim().min(1).max(200)).max(200).optional().default([]),
    dagTaskIds: z.array(z.string().trim().min(1).max(200)).max(200).optional().default([]),
    workItemIds: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  })
  .refine((v) => v.jobIds.length + v.dagTaskIds.length + (v.workItemIds?.length ?? 0) > 0, {
    message: "请至少选择一个需要恢复的任务",
    path: ["jobIds"],
  });
export type RestoreBoardItemsInput = z.infer<typeof RestoreBoardItemsSchema>;

/** 批量清理单条失败明细（部分失败隔离汇报） */
export const BoardCleanupFailedItemSchema = z.object({
  kind: z.enum(["job", "dag", "work_item"]),
  id: z.string().min(1),
  error: z.string(),
});
export type BoardCleanupFailedItem = z.infer<
  typeof BoardCleanupFailedItemSchema
>;

/** 默认过期判定阈值：受阻/失败/停止/待确认超过 24 小时视为过期 */
export const STALE_BLOCKED_THRESHOLD_MS = 24 * 3600 * 1000;

/** 默认排队滞留过期阈值：纯排队未推进超过 72 小时视为过期 */
export const STALE_QUEUED_THRESHOLD_MS = 72 * 3600 * 1000;

export type BoardWorkerJobStatus =
  | "queued"
  | "starting"
  | "running"
  | "needs_input"
  | "done"
  | "failed"
  | "stopped";

export interface BoardWorkerJobLike {
  id: string;
  status: BoardWorkerJobStatus;
  blockedReason?: string | null;
  lastError?: string | null;
  dependsOnJobIds?: readonly string[];
  createdAt: number;
  updatedAt?: number | null;
  finishedAt?: number | null;
}

export interface BoardDagTaskLike {
  id: string;
  status: TaskStatus;
  createdAt: number;
  updatedAt?: number | null;
}

export interface TaskStalenessResult {
  isStale: boolean;
  reason: string | null;
  staleAgeMs: number;
  kind:
    | "none"
    | "blocked_stale"
    | "failed_stale"
    | "stopped_stale"
    | "waiting_stale"
    | "queued_stale"
    | "broken_dependency";
}

function formatStaleAgeLabel(ageMs: number): string {
  const hours = Math.max(1, Math.floor(ageMs / (3600 * 1000)));
  if (hours < 24) {
    return `${hours} 小时`;
  }
  const days = Math.floor(hours / 24);
  return `${days} 天`;
}

const STALE_TEXT_HINT_RE = /(过期|已废弃|已失效|superseded|expired|obsolete|deprecated|dropped)/i;

/** 判定单个 Worker 任务是否已过期/滞留 */
export function evaluateWorkerJobStaleness(
  job: BoardWorkerJobLike,
  options?: {
    nowMs?: number;
    blockedThresholdMs?: number;
    queuedThresholdMs?: number;
    jobStatusById?: ReadonlyMap<string, BoardWorkerJobStatus>;
  },
): TaskStalenessResult {
  const nowMs = options?.nowMs ?? Date.now();
  const blockedThresholdMs =
    options?.blockedThresholdMs ?? STALE_BLOCKED_THRESHOLD_MS;
  const queuedThresholdMs =
    options?.queuedThresholdMs ?? STALE_QUEUED_THRESHOLD_MS;

  if (
    job.status === "starting" ||
    job.status === "running" ||
    job.status === "done"
  ) {
    return { isStale: false, reason: null, staleAgeMs: 0, kind: "none" };
  }

  const lastActivityMs = job.updatedAt ?? job.finishedAt ?? job.createdAt;
  const ageMs = Math.max(0, nowMs - lastActivityMs);

  // 检查前置依赖是否已失败、停止或缺失（已被清理）
  if (
    job.status === "queued" &&
    job.dependsOnJobIds &&
    job.dependsOnJobIds.length > 0 &&
    options?.jobStatusById
  ) {
    for (const depId of job.dependsOnJobIds) {
      const depStatus = options.jobStatusById.get(depId);
      if (!depStatus || depStatus === "failed" || depStatus === "stopped") {
        return {
          isStale: true,
          reason: "前置依赖已失败或失效",
          staleAgeMs: ageMs,
          kind: "broken_dependency",
        };
      }
    }
  }

  const hasBlockedReason = Boolean(job.blockedReason?.trim());

  // 文本中显式标记已过期/废弃的受阻或停止任务直接识别为过期
  if (
    (hasBlockedReason && STALE_TEXT_HINT_RE.test(job.blockedReason ?? "")) ||
    (job.status !== "queued" && STALE_TEXT_HINT_RE.test(job.lastError ?? ""))
  ) {
    return {
      isStale: true,
      reason: "任务已标记过期或前置废弃",
      staleAgeMs: ageMs,
      kind: "blocked_stale",
    };
  }

  if (hasBlockedReason && job.status === "queued") {
    if (ageMs >= blockedThresholdMs) {
      return {
        isStale: true,
        reason: `受阻已超过 ${formatStaleAgeLabel(ageMs)}`,
        staleAgeMs: ageMs,
        kind: "blocked_stale",
      };
    }
    return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
  }

  if (job.status === "failed") {
    if (ageMs >= blockedThresholdMs) {
      return {
        isStale: true,
        reason: `失败滞留超过 ${formatStaleAgeLabel(ageMs)}`,
        staleAgeMs: ageMs,
        kind: "failed_stale",
      };
    }
    return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
  }

  if (job.status === "stopped") {
    if (ageMs >= blockedThresholdMs) {
      return {
        isStale: true,
        reason: `已停止超过 ${formatStaleAgeLabel(ageMs)}`,
        staleAgeMs: ageMs,
        kind: "stopped_stale",
      };
    }
    return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
  }

  if (job.status === "needs_input") {
    if (ageMs >= blockedThresholdMs) {
      return {
        isStale: true,
        reason: `等待确认已超过 ${formatStaleAgeLabel(ageMs)}`,
        staleAgeMs: ageMs,
        kind: "waiting_stale",
      };
    }
    return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
  }

  if (job.status === "queued" && ageMs >= queuedThresholdMs) {
    return {
      isStale: true,
      reason: `排队滞留超过 ${formatStaleAgeLabel(ageMs)}`,
      staleAgeMs: ageMs,
      kind: "queued_stale",
    };
  }

  return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
}

/** 判定单个 DAG 任务是否已过期/滞留 */
export function evaluateDagTaskStaleness(
  task: BoardDagTaskLike,
  options?: {
    nowMs?: number;
    blockedThresholdMs?: number;
    queuedThresholdMs?: number;
  },
): TaskStalenessResult {
  const nowMs = options?.nowMs ?? Date.now();
  const blockedThresholdMs =
    options?.blockedThresholdMs ?? STALE_BLOCKED_THRESHOLD_MS;
  const queuedThresholdMs =
    options?.queuedThresholdMs ?? STALE_QUEUED_THRESHOLD_MS;

  if (
    task.status === "in_progress" ||
    task.status === "done" ||
    task.status === "cancelled"
  ) {
    return { isStale: false, reason: null, staleAgeMs: 0, kind: "none" };
  }

  const lastActivityMs = task.updatedAt ?? task.createdAt;
  const ageMs = Math.max(0, nowMs - lastActivityMs);

  if (
    task.status === "blocked" ||
    task.status === "changes_requested" ||
    task.status === "in_review"
  ) {
    if (ageMs >= blockedThresholdMs) {
      return {
        isStale: true,
        reason: `受阻/滞留已超过 ${formatStaleAgeLabel(ageMs)}`,
        staleAgeMs: ageMs,
        kind: "blocked_stale",
      };
    }
    return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
  }

  if (
    (task.status === "backlog" ||
      task.status === "ready" ||
      task.status === "queued") &&
    ageMs >= queuedThresholdMs
  ) {
    return {
      isStale: true,
      reason: `待办滞留已超过 ${formatStaleAgeLabel(ageMs)}`,
      staleAgeMs: ageMs,
      kind: "queued_stale",
    };
  }

  return { isStale: false, reason: null, staleAgeMs: ageMs, kind: "none" };
}

export type BatchCleanupPreset =
  | "stale_and_blocked"
  | "stale_only"
  | "failed_and_stopped";

export interface BatchCleanupCandidateResult {
  jobIds: string[];
  dagTaskIds: string[];
  totalCount: number;
}

/** 计算批量清理候选范围（严格保护执行中与已完成条目不被误选） */
export function computeBatchCleanupCandidates(
  jobs: readonly BoardWorkerJobLike[],
  dagTasks: readonly BoardDagTaskLike[],
  options?: {
    nowMs?: number;
    preset?: BatchCleanupPreset;
    blockedThresholdMs?: number;
    queuedThresholdMs?: number;
  },
): BatchCleanupCandidateResult {
  const preset = options?.preset ?? "stale_and_blocked";
  const nowMs = options?.nowMs ?? Date.now();
  const jobStatusById = new Map<string, BoardWorkerJobStatus>(
    jobs.map((j) => [j.id, j.status]),
  );

  const jobIds: string[] = [];
  for (const job of jobs) {
    if (
      job.status === "running" ||
      job.status === "starting" ||
      job.status === "done"
    ) {
      continue;
    }
    const staleness = evaluateWorkerJobStaleness(job, {
      nowMs,
      blockedThresholdMs: options?.blockedThresholdMs,
      queuedThresholdMs: options?.queuedThresholdMs,
      jobStatusById,
    });
    const isBlockedOrFailed =
      job.status === "failed" ||
      job.status === "stopped" ||
      job.status === "needs_input" ||
      (job.status === "queued" && Boolean(job.blockedReason?.trim()));
    const isFailedOrStopped =
      job.status === "failed" || job.status === "stopped";

    if (preset === "stale_only" && staleness.isStale) {
      jobIds.push(job.id);
    } else if (
      preset === "stale_and_blocked" &&
      (staleness.isStale || isBlockedOrFailed)
    ) {
      jobIds.push(job.id);
    } else if (preset === "failed_and_stopped" && isFailedOrStopped) {
      jobIds.push(job.id);
    }
  }

  const dagTaskIds: string[] = [];
  for (const task of dagTasks) {
    if (task.status === "in_progress" || task.status === "done") {
      continue;
    }
    const staleness = evaluateDagTaskStaleness(task, {
      nowMs,
      blockedThresholdMs: options?.blockedThresholdMs,
      queuedThresholdMs: options?.queuedThresholdMs,
    });
    const isBlockedOrCancelled =
      task.status === "blocked" ||
      task.status === "cancelled" ||
      task.status === "changes_requested";
    const isCancelled = task.status === "cancelled";

    if (preset === "stale_only" && staleness.isStale) {
      dagTaskIds.push(task.id);
    } else if (
      preset === "stale_and_blocked" &&
      (staleness.isStale || isBlockedOrCancelled)
    ) {
      dagTaskIds.push(task.id);
    } else if (preset === "failed_and_stopped" && isCancelled) {
      dagTaskIds.push(task.id);
    }
  }

  return {
    jobIds,
    dagTaskIds,
    totalCount: jobIds.length + dagTaskIds.length,
  };
}

export type CompletedTimeBucketKey =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "older";

export interface CompletedTimeBucketGroup<T> {
  key: CompletedTimeBucketKey;
  label: string;
  items: T[];
}

const TIME_BUCKET_ORDER: ReadonlyArray<{
  key: CompletedTimeBucketKey;
  label: string;
}> = [
  { key: "today", label: "今天" },
  { key: "yesterday", label: "昨天" },
  { key: "this_week", label: "本周" },
  { key: "this_month", label: "本月" },
  { key: "older", label: "更早" },
];

/** 将已完成条目按本地日历时间分组并按时间倒序排列 */
export function groupCompletedByTimeBucket<T>(
  items: readonly T[],
  getTimestamp: (item: T) => number,
  nowMs: number = Date.now(),
): CompletedTimeBucketGroup<T>[] {
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();
  const startOfYesterday = startOfToday - 24 * 3600 * 1000;
  const startOfWeek = startOfToday - 6 * 24 * 3600 * 1000;
  const startOfMonth = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    1,
  ).getTime();

  const buckets = new Map<CompletedTimeBucketKey, Array<{ item: T; ts: number }>>();
  for (const def of TIME_BUCKET_ORDER) {
    buckets.set(def.key, []);
  }

  for (const item of items) {
    const ts = getTimestamp(item) || 0;
    let key: CompletedTimeBucketKey;
    if (ts >= startOfToday) {
      key = "today";
    } else if (ts >= startOfYesterday) {
      key = "yesterday";
    } else if (ts >= startOfWeek) {
      key = "this_week";
    } else if (ts >= startOfMonth) {
      key = "this_month";
    } else {
      key = "older";
    }
    buckets.get(key)!.push({ item, ts });
  }

  const result: CompletedTimeBucketGroup<T>[] = [];
  for (const def of TIME_BUCKET_ORDER) {
    const entries = buckets.get(def.key)!;
    if (entries.length === 0) continue;
    entries.sort((a, b) => b.ts - a.ts);
    result.push({
      key: def.key,
      label: def.label,
      items: entries.map((e) => e.item),
    });
  }
  return result;
}
