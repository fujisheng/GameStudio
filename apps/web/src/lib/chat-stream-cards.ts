import type { DispatchMessage, SprintContract, WorkerJob } from "./api";
import { formatLiveActivityHeadline } from "./worker-stream-presenter";
import type { TurnActiveWorkerChip } from "../components/TurnExecutionStatusCard";

export interface CapsuleJobMeta {
  id?: string;
  taskTitle?: string;
  roleLabel?: string;
  status?: string;
  ticketStatus?: string | null;
  dependencyProgress?: WorkerJob["dependencyProgress"];
  dependencyBlocked?: WorkerJob["dependencyBlocked"];
  attemptNo?: number;
  agentId?: string;
  modelId?: string | null;
  effectiveModelLabel?: string;
  modelTier?: string;
  intentLane?: string | null;
  sprintContract?: SprintContract | null;
  lastError?: string | null;
  recoveryState?: "waiting_network" | "auto_retrying" | null;
  nextRetryAt?: number | null;
}

const ACTIVE_JOB_STATUSES = new Set([
  "queued",
  "starting",
  "running",
  "needs_input",
]);

/**
 * 判定总控会话流消息是否应在会话流中展示：
 * 冗余的 progress_capsule 已由末尾唯一 TurnExecutionStatusCard 无损收口，不在主会话流中平铺渲染。
 */
export function shouldRenderDispatchMessageInStream(
  msg: Pick<DispatchMessage, "kind">,
): boolean {
  return msg.kind !== "progress_capsule";
}

/**
 * 过滤主会话流中的冗余执行进度卡片，保留对话、成果验收、决策提问与异常消息原序。
 */
export function filterVisibleDispatchMessages<
  T extends Pick<DispatchMessage, "kind">,
>(messages: readonly T[]): T[] {
  return messages.filter(shouldRenderDispatchMessageInStream);
}

/**
 * 解析后台任务的恢复态（优先读取 progress_capsule 载荷中的显式字段，其次识别 lastError 前缀）。
 */
export function resolveWorkerRecoveryState(
  job: Pick<WorkerJob, "lastError">,
  capsuleJob?: CapsuleJobMeta | null,
): "waiting_network" | "auto_retrying" | null {
  if (
    capsuleJob?.recoveryState === "waiting_network" ||
    capsuleJob?.recoveryState === "auto_retrying"
  ) {
    return capsuleJob.recoveryState;
  }
  const err = job.lastError?.trim() ?? "";
  if (err.startsWith("waiting_network:")) {
    return "waiting_network";
  }
  if (err.startsWith("auto_retrying:")) {
    return "auto_retrying";
  }
  return null;
}

function collectLatestCapsuleJobMeta(
  messages: readonly DispatchMessage[],
): Map<string, CapsuleJobMeta> {
  const byId = new Map<string, CapsuleJobMeta>();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.kind !== "progress_capsule") continue;
    const rawJobs = Array.isArray(m.payload?.jobs)
      ? (m.payload.jobs as CapsuleJobMeta[])
      : [];
    for (const item of rawJobs) {
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      if (!id || byId.has(id)) continue;
      byId.set(id, item);
    }
  }
  return byId;
}

/**
 * 组装末尾汇总卡片所需的活跃 Worker 芯片列表，融合最新进度胶囊载荷中的运行器/恢复态/自愈/合约元数据。
 */
export function buildActiveTurnWorkerChips(
  jobs: readonly WorkerJob[],
  messages: readonly DispatchMessage[],
  fallbackAgentId?: string,
): TurnActiveWorkerChip[] {
  const metaByJobId = collectLatestCapsuleJobMeta(messages);
  return jobs
    .filter((j) => ACTIVE_JOB_STATUSES.has(j.status))
    .map((j) => {
      const meta = metaByJobId.get(j.id);
      const agentId =
        meta?.agentId?.trim() ||
        j.agentId?.trim() ||
        fallbackAgentId?.trim() ||
        "antigravity";
      const effectiveModelLabel =
        meta?.effectiveModelLabel?.trim() ||
        j.effectiveModelLabel?.trim() ||
        meta?.modelId?.trim() ||
        j.modelId?.trim() ||
        "默认模型";
      const modelTier = meta?.modelTier?.trim() || j.modelTier || undefined;
      const attemptNo = Math.max(j.attemptNo ?? 1, meta?.attemptNo ?? 1);
      const recoveryState = resolveWorkerRecoveryState(j, meta);
      const lastError = meta?.lastError ?? j.lastError ?? null;
      const sprintContract = j.sprintContract ?? meta?.sprintContract ?? null;

      return {
        id: j.id,
        dispatchMessageId: j.dispatchMessageId ?? null,
        roleLabel: j.roleLabel,
        taskTitle: j.taskTitle,
        status: j.status,
        ticketStatus: j.ticketStatus ?? meta?.ticketStatus ?? null,
        dependencyProgress: j.dependencyProgress ?? meta?.dependencyProgress ?? null,
        dependencyBlocked: j.dependencyBlocked ?? meta?.dependencyBlocked ?? null,
        livePhaseText: formatLiveActivityHeadline(j.liveActivity),
        recoveryState,
        attemptNo,
        lastError,
        agentId,
        effectiveModelLabel,
        modelTier,
        sprintContract,
      };
    });
}

/**
 * 解析当前活跃批次关联的最新胶囊 ID，供末尾汇总卡片直达协作轨迹抽屉使用。
 */
export function resolveLatestActiveCapsuleId(
  jobs: readonly WorkerJob[],
  messages: readonly DispatchMessage[],
): string | null {
  const activeWithCapsule = jobs
    .filter(
      (j) =>
        ACTIVE_JOB_STATUSES.has(j.status) &&
        typeof j.dispatchMessageId === "string" &&
        j.dispatchMessageId.trim().length > 0,
    )
    .sort(
      (a, b) =>
        (b.createdAt ?? b.updatedAt ?? 0) - (a.createdAt ?? a.updatedAt ?? 0),
    );
  if (activeWithCapsule.length > 0) {
    return activeWithCapsule[0]!.dispatchMessageId!.trim();
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.kind === "progress_capsule") {
      return m.id;
    }
  }
  return null;
}

/**
 * 提取活跃任务中首个 L2_optimistic 合约的保护边界提示。
 */
export function extractActiveL2ContractHint(
  activeWorkers: readonly Pick<TurnActiveWorkerChip, "sprintContract">[],
): string | null {
  for (const worker of activeWorkers) {
    const contract = worker.sprintContract;
    if (!contract || contract.lane !== "L2_optimistic") continue;
    const firstGuard = contract.nonGoalsAndProtectedInvariants?.[0];
    if (firstGuard) {
      return `默认假设推进（保护边界：${firstGuard}）`;
    }
  }
  return null;
}
