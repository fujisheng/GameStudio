import type {
  ExecutionTraceNode,
  ExecutionTraceStep,
  MergeQueueItem,
  ProjectExecutionTrace,
  SchedulingTicket,
  WorkerJob,
  WorkerJobStatus,
  WorkerSessionSummary,
} from "./api";
import type { StatusTone } from "./theme-tokens";

export type ExecutionTraceBatchItem = ProjectExecutionTrace["batches"][number];

function jobTimestampPrimary(job: WorkerJob): number {
  return job.createdAt ?? job.startedAt ?? job.updatedAt ?? 0;
}

function jobTimestampSecondary(job: WorkerJob): number {
  return Math.max(
    job.updatedAt ?? 0,
    job.finishedAt ?? 0,
    job.startedAt ?? 0,
    job.createdAt ?? 0,
  );
}

/**
 * Sorts worker jobs strictly from newest (top) to oldest (bottom).
 * Never mutates the input array.
 */
export function sortJobsNewestFirst(jobs: readonly WorkerJob[]): WorkerJob[] {
  return jobs
    .map((job, idx) => ({ job, idx }))
    .sort((a, b) => {
      const primaryDiff = jobTimestampPrimary(b.job) - jobTimestampPrimary(a.job);
      if (primaryDiff !== 0) return primaryDiff;
      const secondaryDiff =
        jobTimestampSecondary(b.job) - jobTimestampSecondary(a.job);
      if (secondaryDiff !== 0) return secondaryDiff;
      return b.idx - a.idx;
    })
    .map((entry) => entry.job);
}

export interface JobActivityContext {
  ticketById?: ReadonlyMap<
    string,
    Pick<SchedulingTicket, "status" | "recovery" | "dependencyBlocked">
  >;
  mergeByTicketId?: ReadonlyMap<string, Pick<MergeQueueItem, "status">>;
}

/**
 * Activity priority for ordering current-task Workers from most active (0) to terminal (3):
 * 0: Actively executing (`running`, `starting`, `merging`, or active running session)
 * 1: Needs immediate producer attention (`needs_input`, `waiting_human`, `merge_blocked`, `ready_to_merge`, recovery)
 * 2: Queued / active pending session
 * 3: Terminal (`done`, `failed`, `stopped`, `cancelled`)
 */
export function getWorkerActivityPriority(
  job: WorkerJob,
  ctx?: JobActivityContext,
): number {
  const ticket = ctx?.ticketById?.get(job.id);
  const mergeItem = ctx?.mergeByTicketId?.get(job.id);
  const hasActiveRunningSession = Boolean(
    job.workerSessions?.some((ws) => ws.isActive && ws.status === "running"),
  );
  const hasAnyActiveSession = Boolean(
    job.workerSessions?.some((ws) => ws.isActive),
  );

  if (
    job.status === "running" ||
    job.status === "starting" ||
    ticket?.status === "running" ||
    ticket?.status === "merging" ||
    hasActiveRunningSession
  ) {
    return 0;
  }

  if (
    job.status === "needs_input" ||
    ticket?.status === "waiting_human" ||
    ticket?.status === "merge_blocked" ||
    ticket?.status === "ready_to_merge" ||
    (ticket?.status === "waiting_deps" &&
      Boolean(ticket?.dependencyBlocked?.abnormalUpstreams?.length)) ||
    mergeItem?.status === "needs_human" ||
    Boolean(ticket?.recovery)
  ) {
    return 1;
  }

  if (
    job.status === "queued" ||
    ticket?.status === "queued" ||
    ticket?.status === "waiting_deps" ||
    hasAnyActiveSession
  ) {
    return 2;
  }

  return 3;
}

export function isJobCurrentlyActive(
  job: WorkerJob,
  ctx?: JobActivityContext,
): boolean {
  return getWorkerActivityPriority(job, ctx) <= 2;
}

/**
 * Sorts WorkerJobs so currently active / attention-needing Workers always appear
 * strictly on top, followed by queued and terminal Workers (newest-first within each tier).
 * Never mutates the input array.
 */
export function sortJobsActiveFirst(
  jobs: readonly WorkerJob[],
  ctx?: JobActivityContext,
): WorkerJob[] {
  return jobs
    .map((job, idx) => ({
      job,
      idx,
      priority: getWorkerActivityPriority(job, ctx),
    }))
    .sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      if (a.priority === 0) {
        const liveDiff =
          (b.job.liveActivity?.lastEventAt ?? jobTimestampSecondary(b.job)) -
          (a.job.liveActivity?.lastEventAt ?? jobTimestampSecondary(a.job));
        if (liveDiff !== 0) return liveDiff;
      }
      const primaryDiff = jobTimestampPrimary(b.job) - jobTimestampPrimary(a.job);
      if (primaryDiff !== 0) return primaryDiff;
      const secondaryDiff =
        jobTimestampSecondary(b.job) - jobTimestampSecondary(a.job);
      if (secondaryDiff !== 0) return secondaryDiff;
      return b.idx - a.idx;
    })
    .map((entry) => entry.job);
}

function sessionActivityPriority(ws: WorkerSessionSummary): number {
  if (ws.isActive && ws.status === "running") return 0;
  if (ws.isActive) return 1;
  if (ws.status === "running" || ws.status === "pending") return 2;
  return 3;
}

/**
 * Sorts WorkerSessionSummary instances with currently active instances on top,
 * breaking ties by attemptNo descending and timestamp descending.
 * Never mutates the input array.
 */
export function sortWorkerSessionsActiveFirst(
  sessions: readonly WorkerSessionSummary[],
): WorkerSessionSummary[] {
  return sessions
    .map((ws, idx) => ({ ws, idx, priority: sessionActivityPriority(ws) }))
    .sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      if (b.ws.attemptNo !== a.ws.attemptNo) {
        return b.ws.attemptNo - a.ws.attemptNo;
      }
      const tsA = a.ws.startedAt ?? a.ws.endedAt ?? a.ws.createdAt ?? 0;
      const tsB = b.ws.startedAt ?? b.ws.endedAt ?? b.ws.createdAt ?? 0;
      if (tsB !== tsA) return tsB - tsA;
      return b.idx - a.idx;
    })
    .map((entry) => entry.ws);
}

/**
 * Resolves which job should be selected by default in the right inspector:
 * 1) Explicit preferredJobId if present
 * 2) Newest job belonging to capsuleMessageId if provided
 * 3) Newest job overall
 */
export function resolvePreferredJobId(
  jobs: readonly WorkerJob[],
  preferredJobId?: string | null,
  capsuleMessageId?: string | null,
): string | null {
  if (jobs.length === 0) {
    return null;
  }
  if (preferredJobId && jobs.some((j) => j.id === preferredJobId)) {
    return preferredJobId;
  }
  const sorted = sortJobsNewestFirst(jobs);
  if (capsuleMessageId) {
    const matchInBatch = sorted.find(
      (j) => j.dispatchMessageId === capsuleMessageId,
    );
    if (matchInBatch) {
      return matchInBatch.id;
    }
  }
  return sorted[0]?.id ?? null;
}

/**
 * Sorts execution trace steps strictly from newest (top) to oldest (bottom).
 * Never mutates the input array.
 */
export function sortTraceStepsNewestFirst(
  steps: readonly ExecutionTraceStep[],
): ExecutionTraceStep[] {
  return steps
    .map((step, idx) => ({ step, idx }))
    .sort((a, b) => {
      const tsDiff = (b.step.timestamp ?? 0) - (a.step.timestamp ?? 0);
      if (tsDiff !== 0) return tsDiff;
      const seqDiff = (b.step.seq ?? 0) - (a.step.seq ?? 0);
      if (seqDiff !== 0) return seqDiff;
      return b.idx - a.idx;
    })
    .map((entry) => entry.step);
}

/**
 * Sorts worker nodes in the collaboration trace roster from newest to oldest.
 */
export function sortTraceWorkerNodesNewestFirst(
  nodes: readonly ExecutionTraceNode[],
): ExecutionTraceNode[] {
  return nodes
    .map((node, idx) => ({ node, idx }))
    .sort((a, b) => {
      const tsA = a.node.startedAt ?? a.node.finishedAt ?? 0;
      const tsB = b.node.startedAt ?? b.node.finishedAt ?? 0;
      if (tsB !== tsA) return tsB - tsA;
      return b.idx - a.idx;
    })
    .map((entry) => entry.node);
}

/**
 * Sorts execution trace batches strictly from newest to oldest.
 */
export function sortTraceBatchesNewestFirst(
  batches: readonly ExecutionTraceBatchItem[],
): ExecutionTraceBatchItem[] {
  return batches
    .map((batch, idx) => ({ batch, idx }))
    .sort((a, b) => {
      const diff = (b.batch.createdAt ?? 0) - (a.batch.createdAt ?? 0);
      if (diff !== 0) return diff;
      return b.idx - a.idx;
    })
    .map((entry) => entry.batch);
}

export function getWorkerStatusLabel(status: WorkerJobStatus | string): string {
  switch (status) {
    case "done":
    case "succeeded":
    case "completed":
    case "merged":
    case "new_outcome":
      return "已完成";
    case "running":
    case "working":
      return "执行中";
    case "starting":
      return "启动中";
    case "planning":
      return "规划中";
    case "waiting_deps":
      return "等待前置";
    case "queued":
    case "pending":
      return "排队中";
    case "needs_input":
    case "needs_you":
    case "pending_decision":
    case "waiting_human":
      return "待确认";
    case "interrupted":
      return "已中断";
    case "blocked":
      return "已受阻";
    case "merge_blocked":
      return "合入待处理";
    case "ready_to_merge":
      return "待合入";
    case "merging":
      return "合入中";
    case "failed":
    case "error":
      return "受阻";
    case "stopped":
      return "已停止";
    case "cancelled":
      return "已取消";
    case "not_found":
      return "未找到";
    case "idle":
      return "空闲";
    case "active":
      return "活跃";
    default:
      return status;
  }
}

export function getWorkerStatusTone(status: WorkerJobStatus | string): StatusTone {
  switch (status) {
    case "running":
    case "starting":
    case "working":
    case "planning":
    case "merging":
    case "active":
      return "success";
    case "needs_input":
    case "needs_you":
    case "pending_decision":
    case "waiting_human":
    case "interrupted":
    case "blocked":
    case "merge_blocked":
      return "warning";
    case "failed":
    case "error":
      return "danger";
    case "done":
    case "succeeded":
    case "completed":
    case "merged":
    case "new_outcome":
    case "stopped":
    case "cancelled":
    case "pending":
    case "ready_to_merge":
    default:
      return "neutral";
  }
}
