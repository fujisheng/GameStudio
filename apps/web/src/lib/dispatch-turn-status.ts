import type {
  ChatQuote,
  DispatchAttachment,
  ProjectDispatchThread,
  WorkerJob,
} from "./api";
import {
  resolveWorkerJobSignal,
  type QuietStatusIcon,
  type StatusSignalKind,
} from "./status-signals";

export const DEFAULT_SEND_REQUEST_TIMEOUT_MS = 15_000;
export const DEFAULT_PLANNING_TIMEOUT_MS = 120_000;

export type TurnLifecycleStage =
  | "received"
  | "planning"
  | "working"
  | "needs_you"
  | "completed"
  | "failed"
  | "timeout";

export type TurnReceiptState = "sending" | "accepted" | "failed" | "timeout";

export interface TurnStatusThreadLike {
  status: string;
  latestDigest?: string | null;
  lastError?: string | null;
  updatedAt?: number;
  interruptedTurn?: ProjectDispatchThread["interruptedTurn"];
}

export interface TurnStatusMessageLike {
  id: string;
  role: string;
  kind: string;
  contentMd: string;
  payload?: Record<string, unknown>;
  createdAt?: number;
}

export interface PendingTurnRecord {
  clientId: string;
  projectId: string;
  text: string;
  targetProjectIds?: string[];
  attachments?: DispatchAttachment[];
  quotes?: ChatQuote[];
  sentAt: number;
  deliveryState: TurnReceiptState;
  confirmedMessageId: string | null;
  baselineLatestMessageId: string | null;
  errorMessage: string | null;
  completedAt: number | null;
}

export interface TurnStepItem {
  key: string;
  label: string;
  state: "done" | "active" | "pending" | "error" | "timeout";
}

export interface DerivedTurnExecutionStatus {
  stage: TurnLifecycleStage;
  stageLabel: string;
  headline: string;
  detail: string;
  elapsedMs: number;
  idleElapsedMs?: number;
  steps: TurnStepItem[];
  activeWorkersCount: number;
  queuedWorkersCount: number;
  needsInputWorkersCount: number;
  doneWorkersCount: number;
  failedWorkersCount: number;
  totalWorkersCount: number;
  activeWorkerLabel: string | null;
  canRetry: boolean;
  retryKind: "resend" | "recover" | null;
  retryText: string | null;
  canRestoreDraft: boolean;
  canRefresh: boolean;
  isPlanningCompat: boolean;
}

export interface WorkerJobStatusMeta {
  label: string;
  dotClass: string;
  textClass: string;
  showDot: boolean;
  breathing: boolean;
  quietIcon: QuietStatusIcon;
  signalKind: StatusSignalKind;
}

const TIMEOUT_ERROR_RE = /timed?\s*out|timeout|abort|超时/i;

export function isTimeoutErrorMessage(message?: string | null): boolean {
  if (!message) {
    return false;
  }
  return TIMEOUT_ERROR_RE.test(message);
}

export function formatElapsedCompact(ms: number): string {
  const safeMs = Math.max(0, ms);
  if (safeMs < 1000) {
    return "<1s";
  }
  const totalSec = Math.floor(safeMs / 1000);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export function getWorkerJobStatusMeta(
  status: string,
  recoveryState?: "waiting_network" | "auto_retrying" | null,
  options?: { unreadCompletion?: boolean; isBlockedQueued?: boolean },
): WorkerJobStatusMeta {
  const signal = resolveWorkerJobSignal(status, {
    recoveryState,
    unreadCompletion: options?.unreadCompletion,
    isBlockedQueued: options?.isBlockedQueued,
  });
  return {
    label: signal.label,
    dotClass: signal.dotClass,
    textClass: signal.textClass,
    showDot: signal.showDot,
    breathing: signal.breathing,
    quietIcon: signal.quietIcon,
    signalKind: signal.kind,
  };
}

export function hasMatchingPersistedUserMessage<T extends TurnStatusMessageLike>(
  messages: readonly T[],
  pending: PendingTurnRecord | null | undefined,
): T | null {
  if (!pending) {
    return null;
  }
  if (pending.confirmedMessageId) {
    const byId = messages.find((m) => m.id === pending.confirmedMessageId);
    if (byId) {
      return byId;
    }
  }

  let startIndex = 0;
  if (pending.baselineLatestMessageId) {
    const baseIdx = messages.findIndex(
      (m) => m.id === pending.baselineLatestMessageId,
    );
    if (baseIdx >= 0) {
      startIndex = baseIdx + 1;
    }
  }

  const normalized = pending.text.trim();
  const pendingAttIds = (pending.attachments ?? []).map((a) => a.id);
  const pendingQuoteIds = (pending.quotes ?? []).map((q) => q.id);
  for (let i = startIndex; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role !== "user") {
      continue;
    }
    if (pendingQuoteIds.length > 0) {
      const msgQuotes = Array.isArray(msg.payload?.quotes)
        ? (msg.payload.quotes as Array<{ id?: string }>)
            .map((q) => q?.id)
            .filter((id): id is string => typeof id === "string")
        : [];
      const sameQuotes =
        msgQuotes.length === pendingQuoteIds.length &&
        pendingQuoteIds.every((id) => msgQuotes.includes(id));
      if (!sameQuotes) {
        continue;
      }
    }
    if (pendingAttIds.length > 0) {
      const msgAtts = Array.isArray(msg.payload?.attachments)
        ? (msg.payload.attachments as Array<{ id?: string }>)
            .map((a) => a?.id)
            .filter((id): id is string => typeof id === "string")
        : [];
      const sameAttachments =
        msgAtts.length === pendingAttIds.length &&
        pendingAttIds.every((id) => msgAtts.includes(id));
      if (sameAttachments && msg.contentMd.trim() === normalized) {
        return msg;
      }
      continue;
    }
    if (msg.contentMd.trim() === normalized) {
      return msg;
    }
  }
  return null;
}

function sliceMessagesAfterAnchor(
  messages: readonly TurnStatusMessageLike[],
  persistedUserMsg: TurnStatusMessageLike | null,
  baselineLatestMessageId: string | null | undefined,
): TurnStatusMessageLike[] {
  if (persistedUserMsg) {
    const idx = messages.findIndex((m) => m.id === persistedUserMsg.id);
    if (idx >= 0) {
      return messages.slice(idx + 1);
    }
  }
  if (baselineLatestMessageId) {
    const baseIdx = messages.findIndex((m) => m.id === baselineLatestMessageId);
    if (baseIdx >= 0) {
      return messages.slice(baseIdx + 1);
    }
  }
  return [];
}

function resolveBatchJobs(
  messages: readonly TurnStatusMessageLike[],
  jobs: readonly WorkerJob[],
): WorkerJob[] {
  const activeJobs = jobs.filter((j) =>
    ["queued", "starting", "running", "needs_input"].includes(j.status),
  );
  if (activeJobs.length > 0) {
    const activeJobIds = new Set(activeJobs.map((j) => j.id));
    const activeCapsuleIds = new Set(
      activeJobs
        .map((j) => j.dispatchMessageId?.trim() || "")
        .filter((id) => id.length > 0),
    );
    return jobs.filter((j) => {
      if (activeJobIds.has(j.id)) {
        return true;
      }
      const cap = j.dispatchMessageId?.trim() || "";
      return cap.length > 0 && activeCapsuleIds.has(cap);
    });
  }

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.kind === "progress_capsule") {
      const linked = jobs.filter((j) => j.dispatchMessageId === m.id);
      if (linked.length > 0) {
        return linked;
      }
      const rawJobs = Array.isArray(m.payload?.jobs)
        ? (m.payload.jobs as Array<{ id?: string }>)
        : [];
      const payloadIds = new Set(
        rawJobs.map((item) => item.id).filter((id): id is string => Boolean(id)),
      );
      if (payloadIds.size > 0) {
        const byPayload = jobs.filter((j) => payloadIds.has(j.id));
        if (byPayload.length > 0) {
          return byPayload;
        }
      }
    }
  }
  if (jobs.length > 0) {
    const newest = [...jobs].sort(
      (a, b) =>
        (b.createdAt ?? b.updatedAt ?? 0) - (a.createdAt ?? a.updatedAt ?? 0),
    )[0]!;
    const latestCapsule = newest.dispatchMessageId?.trim() || "";
    if (latestCapsule) {
      const sameBatch = jobs.filter(
        (j) => (j.dispatchMessageId?.trim() || "") === latestCapsule,
      );
      if (sameBatch.length > 0) {
        return sameBatch;
      }
    }
  }
  return [...jobs];
}

function buildStageSteps(
  stage: TurnLifecycleStage,
  options: {
    hasSendFailure?: boolean;
    hasWorkers?: boolean;
  } = {},
): TurnStepItem[] {
  const hasWorkers = Boolean(options.hasWorkers);
  switch (stage) {
    case "received":
      return [
        { key: "received", label: "已接收", state: "active" },
        { key: "planning", label: "总控分析", state: "pending" },
        { key: "working", label: "协同执行", state: "pending" },
        { key: "completed", label: "已完成", state: "pending" },
      ];
    case "planning":
      return [
        { key: "received", label: "已接收", state: "done" },
        { key: "planning", label: "总控分析", state: "active" },
        { key: "working", label: "协同执行", state: "pending" },
        { key: "completed", label: "已完成", state: "pending" },
      ];
    case "working":
      return [
        { key: "received", label: "已接收", state: "done" },
        { key: "planning", label: "总控分析", state: "done" },
        { key: "working", label: "协同执行", state: "active" },
        { key: "completed", label: "已完成", state: "pending" },
      ];
    case "needs_you":
      return [
        { key: "received", label: "已接收", state: "done" },
        { key: "planning", label: "总控分析", state: "done" },
        { key: "needs_you", label: "等待确认", state: "active" },
        { key: "completed", label: "已完成", state: "pending" },
      ];
    case "completed":
      return hasWorkers
        ? [
            { key: "received", label: "已接收", state: "done" },
            { key: "planning", label: "总控分析", state: "done" },
            { key: "working", label: "协同执行", state: "done" },
            { key: "completed", label: "已完成", state: "done" },
          ]
        : [
            { key: "received", label: "已接收", state: "done" },
            { key: "planning", label: "总控分析", state: "done" },
            { key: "completed", label: "已完成", state: "done" },
          ];
    case "failed":
      return options.hasSendFailure
        ? [
            { key: "received", label: "发送请求", state: "error" },
            { key: "planning", label: "总控分析", state: "pending" },
            { key: "completed", label: "已完成", state: "pending" },
          ]
        : [
            { key: "received", label: "已接收", state: "done" },
            { key: "planning", label: "执行异常", state: "error" },
            { key: "completed", label: "已完成", state: "pending" },
          ];
    case "timeout":
      return options.hasSendFailure
        ? [
            { key: "received", label: "发送请求", state: "timeout" },
            { key: "planning", label: "总控分析", state: "pending" },
            { key: "completed", label: "已完成", state: "pending" },
          ]
        : [
            { key: "received", label: "已接收", state: "done" },
            { key: "planning", label: "等待超时", state: "timeout" },
            { key: "completed", label: "已完成", state: "pending" },
          ];
  }
}

const STALE_TERMINAL_DIGEST_RE =
  /^(?:上一轮已完成|工单已完成并合入主干|跨项目调度工单已交付合入|总控规划中|通用总控规划中|规划中)$/;
const GENERIC_PLANNING_DIGEST_RE =
  /^(?:已接收|总控已接管|通用总控已接管|总控正在评估|通用总控正在跨项目评估)/;

function resolvePlanningDetail(
  thread: TurnStatusThreadLike | null | undefined,
  elapsedMs: number,
  scope: "project" | "global",
): string {
  const rawDigest = thread?.latestDigest?.trim() ?? "";
  const hasLiveDigest =
    Boolean(rawDigest) && !STALE_TERMINAL_DIGEST_RE.test(rawDigest);
  const base = hasLiveDigest
    ? rawDigest
    : scope === "global"
      ? "通用总控正在分析跨项目指令与调度路由"
      : "总控正在分析需求与规划任务";

  if (elapsedMs >= 45_000) {
    return `${base} · 深度规划耗时较长，状态将实时同步，请稍候…`;
  }
  if (elapsedMs >= 18_000) {
    return `${base} · 拆解执行步骤与依赖关系…`;
  }
  if (
    elapsedMs >= 6_000 &&
    (!hasLiveDigest || GENERIC_PLANNING_DIGEST_RE.test(base))
  ) {
    return `${base} · 检索项目上下文与能力包…`;
  }
  return hasLiveDigest ? base : `${base}，请稍候…`;
}

export interface DeriveTurnStatusInput {
  thread: TurnStatusThreadLike | null | undefined;
  messages: readonly TurnStatusMessageLike[];
  jobs: readonly WorkerJob[];
  scope?: "project" | "global";
  pendingTurn?: PendingTurnRecord | null;
  lastHeartbeatAt?: number | null;
  nowMs: number;
  planningTimeoutMs?: number;
  activeAgent: string;
  effectiveModelLabel: string;
  suppressSeenOutcomeCard?: boolean;
}

export function deriveTurnExecutionStatus(
  input: DeriveTurnStatusInput,
): DerivedTurnExecutionStatus | null {
  const {
    thread,
    messages,
    jobs,
    scope = "project",
    pendingTurn,
    nowMs,
    planningTimeoutMs = DEFAULT_PLANNING_TIMEOUT_MS,
    suppressSeenOutcomeCard = false,
  } = input;

  const persistedUserMsg = hasMatchingPersistedUserMessage(messages, pendingTurn);
  const trailingMessages = pendingTurn
    ? sliceMessagesAfterAnchor(
        messages,
        persistedUserMsg,
        pendingTurn.baselineLatestMessageId,
      )
    : [];

  const hasReplyAfterPending = trailingMessages.some(
    (m) => m.role !== "user" && m.kind !== "error",
  );
  const latestErrorAfterPending = [...trailingMessages]
    .reverse()
    .find((m) => m.kind === "error");

  const lastUserMessage = [...messages]
    .reverse()
    .find((m) => m.role === "user");
  const lastMessage = messages[messages.length - 1] ?? null;

  const batchJobs = resolveBatchJobs(messages, jobs);
  const activeWorkers = batchJobs.filter((j) =>
    ["running", "starting"].includes(j.status),
  );
  const waitingDepsWorkers = batchJobs.filter(
    (j) => j.ticketStatus === "waiting_deps",
  );
  const queuedWorkers = batchJobs.filter(
    (j) => j.status === "queued" && j.ticketStatus !== "waiting_deps",
  );
  const needsInputWorkers = batchJobs.filter((j) => j.status === "needs_input");
  const doneWorkers = batchJobs.filter((j) => j.status === "done");
  const failedWorkers = batchJobs.filter((j) =>
    ["failed", "stopped"].includes(j.status),
  );
  const totalWorkersCount = batchJobs.length;
  const firstActiveWorker =
    activeWorkers[0] ??
    needsInputWorkers[0] ??
    queuedWorkers[0] ??
    waitingDepsWorkers[0] ??
    null;
  const activeWorkerLabel = firstActiveWorker
    ? `${firstActiveWorker.roleLabel} · ${firstActiveWorker.taskTitle}`
    : null;

  const baseCounts = {
    activeWorkersCount: activeWorkers.length,
    queuedWorkersCount: queuedWorkers.length + waitingDepsWorkers.length,
    needsInputWorkersCount: needsInputWorkers.length,
    doneWorkersCount: doneWorkers.length,
    failedWorkersCount: failedWorkers.length,
    totalWorkersCount,
    activeWorkerLabel,
  };

  // 1. 0ms 发送瞬间（尚未收到服务器 202）
  if (pendingTurn?.deliveryState === "sending") {
    return {
      stage: "received",
      stageLabel: "已接收",
      headline:
        scope === "global"
          ? "已收到你的消息，正在进入通用总控队列"
          : "已收到你的消息，正在进入总控队列",
      detail: "等待总控签收…",
      elapsedMs: Math.max(0, nowMs - pendingTurn.sentAt),
      idleElapsedMs: Math.max(0, nowMs - pendingTurn.sentAt),
      steps: buildStageSteps("received"),
      ...baseCounts,
      activeWorkersCount: 0,
      queuedWorkersCount: 0,
      needsInputWorkersCount: 0,
      doneWorkersCount: 0,
      failedWorkersCount: 0,
      totalWorkersCount: 0,
      activeWorkerLabel: null,
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 2. 前端发送请求超时
  if (pendingTurn?.deliveryState === "timeout") {
    return {
      stage: "timeout",
      stageLabel: "超时",
      headline: "消息发送超时",
      detail:
        pendingTurn.errorMessage ||
        "控制面暂未响应，可重试发送或恢复草稿。",
      elapsedMs: Math.max(0, (pendingTurn.completedAt ?? nowMs) - pendingTurn.sentAt),
      idleElapsedMs: 0,
      steps: buildStageSteps("timeout", { hasSendFailure: true }),
      ...baseCounts,
      canRetry: true,
      retryKind: "resend",
      retryText: pendingTurn.text,
      canRestoreDraft: true,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 3. 前端发送请求失败
  if (pendingTurn?.deliveryState === "failed") {
    return {
      stage: "failed",
      stageLabel: "失败",
      headline: "消息发送失败",
      detail:
        pendingTurn.errorMessage || "请求未能送达总控，请检查连接后点击重试。",
      elapsedMs: Math.max(0, (pendingTurn.completedAt ?? nowMs) - pendingTurn.sentAt),
      idleElapsedMs: 0,
      steps: buildStageSteps("failed", { hasSendFailure: true }),
      ...baseCounts,
      canRetry: true,
      retryKind: "resend",
      retryText: pendingTurn.text,
      canRestoreDraft: true,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 4. 服务端调度失败或超时（thread.status === "error" 或刚产出的 error 气泡）
  const hasTrailingErrorOnly =
    Boolean(latestErrorAfterPending) &&
    !hasReplyAfterPending &&
    thread?.status !== "planning" &&
    thread?.status !== "working";
  const isThreadInError =
    thread?.status === "error" ||
    hasTrailingErrorOnly ||
    (lastMessage?.kind === "error" && thread?.status === "idle" && Boolean(thread?.lastError));

  if (isThreadInError) {
    const errDetail =
      thread?.lastError?.trim() ||
      latestErrorAfterPending?.contentMd ||
      (lastMessage?.kind === "error" ? lastMessage.contentMd : "") ||
      "总控执行本轮任务时出现异常，请重试或检查配置。";
    const timedOut = isTimeoutErrorMessage(errDetail);
    const retryKind: "resend" | "recover" | null = thread?.interruptedTurn
      ? "recover"
      : pendingTurn?.text || lastUserMessage?.contentMd
        ? "resend"
        : null;
    const retryText =
      thread?.interruptedTurn?.userInput ??
      pendingTurn?.text ??
      lastUserMessage?.contentMd ??
      null;
    const startedAt =
      pendingTurn?.sentAt ??
      thread?.interruptedTurn?.startedAt ??
      thread?.updatedAt ??
      nowMs;

    return {
      stage: timedOut ? "timeout" : "failed",
      stageLabel: timedOut ? "超时" : "失败",
      headline: timedOut ? "等待总控回复超时" : "执行失败",
      detail: errDetail,
      elapsedMs: Math.max(0, (pendingTurn?.completedAt ?? nowMs) - startedAt),
      idleElapsedMs: 0,
      steps: buildStageSteps(timedOut ? "timeout" : "failed"),
      ...baseCounts,
      canRetry: Boolean(retryKind),
      retryKind,
      retryText,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 5. 总控已接收 / 规划等待中
  const awaitingFirstReplyAfterAccept =
    pendingTurn?.deliveryState === "accepted" &&
    !hasReplyAfterPending &&
    !["working", "needs_you", "new_outcome", "error"].includes(
      thread?.status ?? "",
    );

  if (thread?.status === "planning" || awaitingFirstReplyAfterAccept) {
    const startedAt =
      pendingTurn?.sentAt ??
      thread?.interruptedTurn?.startedAt ??
      thread?.updatedAt ??
      nowMs;
    const elapsedMs = Math.max(0, nowMs - startedAt);
    let lastActivityAt = startedAt;
    if (
      typeof input.lastHeartbeatAt === "number" &&
      Number.isFinite(input.lastHeartbeatAt) &&
      input.lastHeartbeatAt > lastActivityAt
    ) {
      lastActivityAt = input.lastHeartbeatAt;
    }
    if (
      typeof thread?.updatedAt === "number" &&
      Number.isFinite(thread.updatedAt) &&
      thread.updatedAt > lastActivityAt
    ) {
      lastActivityAt = thread.updatedAt;
    }
    for (const msg of trailingMessages) {
      if (
        typeof msg.createdAt === "number" &&
        Number.isFinite(msg.createdAt) &&
        msg.createdAt > lastActivityAt
      ) {
        lastActivityAt = msg.createdAt;
      }
    }
    lastActivityAt = Math.min(nowMs, lastActivityAt);
    const idleElapsedMs = Math.max(0, nowMs - lastActivityAt);

    if (pendingTurn?.deliveryState === "accepted" && thread?.status !== "planning") {
      return {
        stage: "received",
        stageLabel: "已接收",
        headline:
          scope === "global"
            ? "通用总控已接收，已进入调度队列"
            : "总控已接收，已进入调度队列",
        detail: "正在唤醒总控调度器，准备分析需求…",
        elapsedMs,
        idleElapsedMs,
        steps: buildStageSteps("received"),
        ...baseCounts,
        canRetry: false,
        retryKind: null,
        retryText: null,
        canRestoreDraft: false,
        canRefresh: false,
        isPlanningCompat: false,
      };
    }

    if (idleElapsedMs >= planningTimeoutMs) {
      const retryKind: "resend" | "recover" | null = thread?.interruptedTurn
        ? "recover"
        : pendingTurn?.text || lastUserMessage?.contentMd
          ? "resend"
          : null;
      const retryText =
        thread?.interruptedTurn?.userInput ??
        pendingTurn?.text ??
        lastUserMessage?.contentMd ??
        null;
      return {
        stage: "timeout",
        stageLabel: "超时",
        headline: "等待总控回复超时",
        detail:
          "长时间未收到总控进展心跳，后台可能仍在处理，可稍候或重新发起。",
        elapsedMs,
        idleElapsedMs,
        steps: buildStageSteps("timeout"),
        ...baseCounts,
        canRetry: Boolean(retryKind),
        retryKind,
        retryText,
        canRestoreDraft: false,
        canRefresh: false,
        isPlanningCompat: true,
      };
    }

    const detail = resolvePlanningDetail(thread, elapsedMs, scope);

    return {
      stage: "planning",
      stageLabel: "进行中",
      headline: scope === "global" ? "通用总控分析调度中" : "总控分析规划中",
      detail,
      elapsedMs,
      idleElapsedMs,
      steps: buildStageSteps("planning"),
      ...baseCounts,
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: true,
    };
  }

  // 6. 后台 Worker 执行中
  const hasRunningJobs =
    activeWorkers.length > 0 ||
    queuedWorkers.length > 0 ||
    waitingDepsWorkers.length > 0 ||
    needsInputWorkers.length > 0;
  if (thread?.status === "working" || hasRunningJobs) {
    const startedAt =
      pendingTurn?.sentAt ??
      firstActiveWorker?.startedAt ??
      firstActiveWorker?.createdAt ??
      thread?.updatedAt ??
      nowMs;
    const countParts = [
      `${activeWorkers.length} 执行中`,
      ...(waitingDepsWorkers.length > 0
        ? [`${waitingDepsWorkers.length} 等待前置`]
        : []),
      `${queuedWorkers.length} 排队中`,
      ...(needsInputWorkers.length > 0
        ? [`${needsInputWorkers.length} 待确认`]
        : []),
      `${doneWorkers.length} 已完成`,
      ...(failedWorkers.length > 0 ? [`${failedWorkers.length} 异常`] : []),
    ];
    const liveFocusCount =
      activeWorkers.length > 0
        ? activeWorkers.length
        : needsInputWorkers.length > 0
          ? needsInputWorkers.length
          : queuedWorkers.length;
    const activeSuffix = activeWorkerLabel
      ? liveFocusCount > 1
        ? `（当前：${activeWorkerLabel} 等 ${liveFocusCount} 项）`
        : `（当前：${activeWorkerLabel}）`
      : "";
    const progressDetail =
      totalWorkersCount > 0
        ? `共 ${totalWorkersCount} 项任务：${countParts.join("、")}${activeSuffix}`
        : thread?.latestDigest?.trim() ||
          "后台子代理正在协同执行当前需求…";

    return {
      stage: "working",
      stageLabel: "进行中",
      headline: scope === "global" ? "跨项目协同执行中" : "后台协同执行中",
      detail: progressDetail,
      elapsedMs: Math.max(0, nowMs - startedAt),
      idleElapsedMs: 0,
      steps: buildStageSteps("working", { hasWorkers: true }),
      ...baseCounts,
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 7. 等待制作人确认
  if (thread?.status === "needs_you") {
    const startedAt = pendingTurn?.sentAt ?? thread.updatedAt ?? nowMs;
    return {
      stage: "needs_you",
      stageLabel: "待确认",
      headline: "等待你的确认",
      detail:
        failedWorkers.length > 0
          ? `有 ${failedWorkers.length} 项任务需要留意或决策，请查看上方卡片。`
          : "请查看上方决策卡片确认方案，确认后将继续推进。",
      elapsedMs: Math.max(0, nowMs - startedAt),
      idleElapsedMs: 0,
      steps: buildStageSteps("needs_you", { hasWorkers: totalWorkersCount > 0 }),
      ...baseCounts,
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  // 8. 已完成（新成果产出 或 刚发送的本轮收到正式答复）
  const hasCurrentTurnOutcome =
    pendingTurn?.deliveryState === "accepted" &&
    hasReplyAfterPending &&
    (thread?.status === "idle" || thread?.status === "new_outcome");
  const showHistoricOutcomeCard =
    thread?.status === "new_outcome" && !suppressSeenOutcomeCard;

  if (showHistoricOutcomeCard || hasCurrentTurnOutcome) {
    const startedAt = pendingTurn?.sentAt ?? thread?.updatedAt ?? nowMs;
    const endedAt = pendingTurn?.completedAt ?? nowMs;
    const detail =
      totalWorkersCount > 0 && thread?.status === "new_outcome"
        ? `本轮 ${doneWorkers.length}/${totalWorkersCount} 项任务已完成。`
        : scope === "global"
          ? "通用总控已完成本轮回复。"
          : "总控已完成本轮回复。";

    return {
      stage: "completed",
      stageLabel: "已完成",
      headline: "本轮执行已完成",
      detail,
      elapsedMs: Math.max(0, endedAt - startedAt),
      idleElapsedMs: 0,
      steps: buildStageSteps("completed", {
        hasWorkers: totalWorkersCount > 0 && thread?.status === "new_outcome",
      }),
      ...baseCounts,
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };
  }

  return null;
}
