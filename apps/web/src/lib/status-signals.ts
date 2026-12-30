import type { DispatchThreadStatus } from "./api";
import type {
  TicketDependencyBlockedState,
  TicketDependencyProgress,
} from "@gamestudio/protocol";
import type { ProjectSubviewKey } from "./sidebar-unread";
import {
  getStatusBadgeClass,
  getStatusDotClass,
  getStatusTextClass,
  type StatusTone,
} from "./theme-tokens";

export type StatusSignalKind =
  | "in_progress"
  | "unread_completion"
  | "attention"
  | "blocked_error"
  | "quiet";

export type QuietStatusIcon = "check" | "clock" | "pause" | "none";

export interface StatusSignalSpec {
  kind: StatusSignalKind;
  tone: StatusTone;
  showDot: boolean;
  breathing: boolean;
  dotClass: string;
  textClass: string;
  badgeClass: string;
  label: string;
  quietIcon: QuietStatusIcon;
}

export interface CompletedJobRef {
  id: string;
  status: string;
  finishedAt?: number | null;
  updatedAt?: number | null;
}

export type ProjectOutcomeSignalsMap = Record<string, string | null>;

export interface CompletionSeenState {
  outcomes: Record<string, string>;
  jobs: Record<string, Record<string, string>>;
}

export type ActiveCompletionViewTarget =
  | { scope: "project"; projectId: string; viewMode: ProjectSubviewKey }
  | { scope: "global_chat" }
  | null;

export const GLOBAL_OUTCOME_KEY = "__global__";
const COMPLETION_STORAGE_PREFIX = "gamestudio_completion_seen_v1";

function buildSpec(
  kind: StatusSignalKind,
  tone: StatusTone,
  label: string,
  options?: {
    showDot?: boolean;
    breathing?: boolean;
    quietIcon?: QuietStatusIcon;
    badgeTone?: StatusTone;
  },
): StatusSignalSpec {
  const showDot = options?.showDot ?? kind !== "quiet";
  const breathing = Boolean(showDot && options?.breathing);
  return {
    kind,
    tone,
    showDot,
    breathing,
    dotClass: showDot ? getStatusDotClass(tone, breathing) : "",
    textClass: getStatusTextClass(tone),
    badgeClass: getStatusBadgeClass(options?.badgeTone ?? tone),
    label,
    quietIcon: options?.quietIcon ?? "none",
  };
}

/**
 * Resolves a worker job / ticket status into a restrained, site-wide consistent signal.
 * Only genuinely active in-progress states breathe; read completions and idle/queued/stopped
 * states emit no green dot and carry quiet semantic icons/labels instead.
 */
export function resolveWorkerJobSignal(
  status: string,
  options?: {
    recoveryState?: "waiting_network" | "auto_retrying" | null;
    unreadCompletion?: boolean;
    isBlockedQueued?: boolean;
    ticketStatus?: string | null;
    dependencyProgress?: TicketDependencyProgress | null;
    dependencyBlocked?: TicketDependencyBlockedState | null;
  },
): StatusSignalSpec {
  if (
    options?.ticketStatus === "waiting_deps" ||
    status === "waiting_deps"
  ) {
    if (
      options?.dependencyBlocked &&
      options.dependencyBlocked.abnormalUpstreams.length > 0
    ) {
      return buildSpec("attention", "warning", "前置异常", {
        showDot: true,
        breathing: false,
      });
    }
    const progress = options?.dependencyProgress;
    const label =
      progress && progress.total > 0
        ? `等待前置 (${progress.satisfied}/${progress.total})`
        : "等待前置";
    return buildSpec("quiet", "neutral", label, {
      showDot: false,
      breathing: false,
      quietIcon: "clock",
    });
  }
  if (status === "queued" && options?.recoveryState === "waiting_network") {
    return buildSpec("attention", "warning", "等待网络恢复", {
      showDot: true,
      breathing: false,
    });
  }
  if (status === "queued" && options?.recoveryState === "auto_retrying") {
    return buildSpec("in_progress", "warning", "自动自愈中", {
      showDot: true,
      breathing: true,
    });
  }
  if (status === "queued" && options?.isBlockedQueued) {
    return buildSpec("attention", "warning", "已受阻", {
      showDot: true,
      breathing: false,
    });
  }

  switch (status) {
    case "running":
    case "working":
    case "active":
      return buildSpec("in_progress", "success", "执行中", {
        showDot: true,
        breathing: true,
      });
    case "starting":
      return buildSpec("in_progress", "success", "启动中", {
        showDot: true,
        breathing: true,
      });
    case "planning":
      return buildSpec("in_progress", "success", "规划中", {
        showDot: true,
        breathing: true,
      });
    case "needs_input":
    case "needs_you":
    case "pending_decision":
    case "waiting_human":
      return buildSpec("attention", "warning", "待确认", {
        showDot: true,
        breathing: false,
      });
    case "interrupted":
      return buildSpec("attention", "warning", "已中断", {
        showDot: true,
        breathing: false,
      });
    case "blocked":
      return buildSpec("attention", "warning", "已受阻", {
        showDot: true,
        breathing: false,
      });
    case "merge_blocked":
      return buildSpec("attention", "warning", "合入待处理", {
        showDot: true,
        breathing: false,
      });
    case "merging":
      return buildSpec("in_progress", "success", "合入中", {
        showDot: true,
        breathing: true,
      });
    case "ready_to_merge":
      return buildSpec("quiet", "neutral", "待合入", {
        showDot: false,
        breathing: false,
        quietIcon: "clock",
      });
    case "failed":
    case "error":
      return buildSpec("blocked_error", "danger", "失败", {
        showDot: true,
        breathing: false,
      });
    case "done":
    case "succeeded":
    case "completed":
    case "merged":
    case "new_outcome":
      if (options?.unreadCompletion) {
        return buildSpec("unread_completion", "success", "已完成", {
          showDot: true,
          breathing: false,
          quietIcon: "check",
          badgeTone: "neutral",
        });
      }
      return buildSpec("quiet", "neutral", "已完成", {
        showDot: false,
        breathing: false,
        quietIcon: "check",
      });
    case "stopped":
    case "cancelled":
      return buildSpec("quiet", "neutral", status === "cancelled" ? "已取消" : "已停止", {
        showDot: false,
        breathing: false,
        quietIcon: "pause",
      });
    case "queued":
    case "pending":
      return buildSpec("quiet", "neutral", "排队中", {
        showDot: false,
        breathing: false,
        quietIcon: "clock",
      });
    case "idle":
      return buildSpec("quiet", "neutral", "空闲", {
        showDot: false,
        breathing: false,
        quietIcon: "none",
      });
    case "not_found":
      return buildSpec("quiet", "neutral", "未找到", {
        showDot: false,
        breathing: false,
        quietIcon: "none",
      });
    default:
      return buildSpec("quiet", "neutral", status || "排队中", {
        showDot: false,
        breathing: false,
        quietIcon: "none",
      });
  }
}

/**
 * Resolves a project / global dispatch thread state into a restrained sidebar/topbar/board signal.
 */
export function resolveProjectDispatchSignal(input: {
  threadStatus?: DispatchThreadStatus | string | null;
  projectStatus?: string | null;
  pendingDecisionCount?: number;
  hasUnreadCompletion?: boolean;
  hasUnreadSubview?: boolean;
  isExpanded?: boolean;
}): StatusSignalSpec {
  const {
    threadStatus,
    projectStatus,
    pendingDecisionCount = 0,
    hasUnreadCompletion = false,
    hasUnreadSubview = false,
    isExpanded = false,
  } = input;

  if (projectStatus === "paused" || threadStatus === "paused") {
    return buildSpec("quiet", "neutral", "已暂停", {
      showDot: false,
      breathing: false,
      quietIcon: "pause",
    });
  }

  if (threadStatus === "needs_you" || pendingDecisionCount > 0) {
    return buildSpec("attention", "warning", "待拍板", {
      showDot: true,
      breathing: false,
    });
  }

  if (threadStatus === "planning") {
    return buildSpec("in_progress", "success", "规划中", {
      showDot: true,
      breathing: true,
    });
  }

  if (threadStatus === "working") {
    return buildSpec("in_progress", "success", "协同制作中", {
      showDot: true,
      breathing: true,
    });
  }

  if (threadStatus === "error") {
    return buildSpec("blocked_error", "danger", "需留意", {
      showDot: true,
      breathing: false,
    });
  }

  if (hasUnreadCompletion || (!isExpanded && hasUnreadSubview)) {
    return buildSpec("unread_completion", "success", "有新成果", {
      showDot: true,
      breathing: false,
      quietIcon: "check",
      badgeTone: "neutral",
    });
  }

  if (threadStatus === "new_outcome") {
    return buildSpec("quiet", "neutral", "已完成", {
      showDot: false,
      breathing: false,
      quietIcon: "check",
    });
  }

  return buildSpec("quiet", "neutral", "空闲", {
    showDot: false,
    breathing: false,
    quietIcon: "none",
  });
}

/**
 * Resolves ACP / WebSocket / Relay / LAN runtime states.
 * Healthy ready/connected states remain completely quiet (no green dot);
 * only transitional connecting/reconnecting (breathing amber), degraded (static amber),
 * or error/disconnected (static danger) surface a dot.
 */
export function resolveConnectionRuntimeSignal(input: {
  kind: "acp" | "ws" | "relay" | "lan";
  state:
    | "ready"
    | "connected"
    | "connecting"
    | "reconnecting"
    | "degraded"
    | "error"
    | "disconnected"
    | "checking"
    | "disabled";
  label: string;
}): StatusSignalSpec {
  switch (input.state) {
    case "ready":
    case "connected":
      return buildSpec("quiet", "neutral", input.label, {
        showDot: false,
        breathing: false,
        quietIcon: "check",
      });
    case "connecting":
    case "reconnecting":
      return buildSpec("in_progress", "warning", input.label, {
        showDot: true,
        breathing: true,
      });
    case "degraded":
      return buildSpec("attention", "warning", input.label, {
        showDot: true,
        breathing: false,
      });
    case "error":
      return buildSpec("blocked_error", "danger", input.label, {
        showDot: true,
        breathing: false,
      });
    case "disconnected":
      return buildSpec(
        input.kind === "ws" ? "blocked_error" : "quiet",
        input.kind === "ws" ? "danger" : "neutral",
        input.label,
        {
          showDot: input.kind === "ws",
          breathing: false,
        },
      );
    case "checking":
    case "disabled":
    default:
      return buildSpec("quiet", "neutral", input.label, {
        showDot: false,
        breathing: false,
        quietIcon: "none",
      });
  }
}

export function getCompletionSeenStorageKey(
  userId: string | null | undefined,
): string {
  const safeId = userId && userId.trim() ? userId.trim() : "anon";
  return `${COMPLETION_STORAGE_PREFIX}:${safeId}`;
}

export function createEmptyCompletionSeenState(): CompletionSeenState {
  return { outcomes: {}, jobs: {} };
}

export function readCompletionSeenState(storageKey: string): CompletionSeenState {
  if (typeof window === "undefined") {
    return createEmptyCompletionSeenState();
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return createEmptyCompletionSeenState();
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return createEmptyCompletionSeenState();
    }
    const obj = parsed as Record<string, unknown>;
    const outcomes: Record<string, string> = {};
    if (obj.outcomes && typeof obj.outcomes === "object" && !Array.isArray(obj.outcomes)) {
      for (const [k, v] of Object.entries(obj.outcomes as Record<string, unknown>)) {
        if (typeof v === "string") {
          outcomes[k] = v;
        }
      }
    }
    const jobs: Record<string, Record<string, string>> = {};
    if (obj.jobs && typeof obj.jobs === "object" && !Array.isArray(obj.jobs)) {
      for (const [pid, mapVal] of Object.entries(obj.jobs as Record<string, unknown>)) {
        if (!mapVal || typeof mapVal !== "object" || Array.isArray(mapVal)) {
          continue;
        }
        const cleanedProjectJobs: Record<string, string> = {};
        for (const [jobId, fp] of Object.entries(mapVal as Record<string, unknown>)) {
          if (typeof fp === "string") {
            cleanedProjectJobs[jobId] = fp;
          }
        }
        jobs[pid] = cleanedProjectJobs;
      }
    }
    return { outcomes, jobs };
  } catch {
    return createEmptyCompletionSeenState();
  }
}

export function writeCompletionSeenState(
  storageKey: string,
  state: CompletionSeenState,
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function buildProjectOutcomeFingerprint(input: {
  projectId: string;
  status: DispatchThreadStatus | string;
  doneJobsCount?: number;
  updatedAt?: number;
  latestDigest?: string | null;
}): string | null {
  if (input.status !== "new_outcome") {
    return null;
  }
  return `new_outcome|done=${input.doneJobsCount ?? 0}|ts=${input.updatedAt ?? 0}|digest=${input.latestDigest ?? ""}`;
}

export function buildGlobalOutcomeFingerprint(
  globalThread:
    | {
        status: DispatchThreadStatus | string;
        updatedAt?: number;
        latestDigest?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!globalThread || globalThread.status !== "new_outcome") {
    return null;
  }
  return `new_outcome|ts=${globalThread.updatedAt ?? 0}|digest=${globalThread.latestDigest ?? ""}`;
}

export function buildCompletedJobFingerprint(
  job: Pick<CompletedJobRef, "id" | "status" | "finishedAt" | "updatedAt">,
): string | null {
  if (job.status !== "done") {
    return null;
  }
  return `${job.id}:${job.finishedAt ?? job.updatedAt ?? 0}`;
}

function isViewingOutcomeTarget(
  outcomeKey: string,
  activeTarget: ActiveCompletionViewTarget,
): boolean {
  if (!activeTarget) {
    return false;
  }
  if (outcomeKey === GLOBAL_OUTCOME_KEY) {
    return activeTarget.scope === "global_chat";
  }
  return (
    activeTarget.scope === "project" &&
    activeTarget.projectId === outcomeKey &&
    (activeTarget.viewMode === "chat" ||
      activeTarget.viewMode === "board" ||
      activeTarget.viewMode === "reports")
  );
}

/**
 * Reconciles project/global completion baseline:
 * - Cold start (seen[key] === undefined) silently baselines current state so historical done items never flash unread.
 * - Viewing the target immediately marks the completion fingerprint as seen.
 * - Transitioning back into a non-outcome state clears seen[key] to "" so the next completion re-triggers unread.
 */
export function reconcileCompletionSeenState(
  prevSeen: CompletionSeenState,
  currentOutcomes: ProjectOutcomeSignalsMap,
  activeTarget: ActiveCompletionViewTarget,
): { nextSeen: CompletionSeenState; changed: boolean } {
  let changed = false;
  const baseOutcomes = prevSeen?.outcomes ?? {};
  let nextOutcomes = baseOutcomes;

  for (const [key, currentFp] of Object.entries(currentOutcomes)) {
    const prevFp = nextOutcomes[key];
    const isViewing = isViewingOutcomeTarget(key, activeTarget);

    if (currentFp === null) {
      if (prevFp !== "") {
        if (!changed) {
          nextOutcomes = { ...baseOutcomes };
          changed = true;
        }
        nextOutcomes[key] = "";
      }
      continue;
    }

    if (prevFp === undefined || isViewing) {
      if (prevFp !== currentFp) {
        if (!changed) {
          nextOutcomes = { ...baseOutcomes };
          changed = true;
        }
        nextOutcomes[key] = currentFp;
      }
    }
  }

  if (!changed) {
    return { nextSeen: prevSeen, changed: false };
  }
  return {
    nextSeen: {
      outcomes: nextOutcomes,
      jobs: prevSeen?.jobs ?? {},
    },
    changed: true,
  };
}

export function isProjectOutcomeUnread(
  seenState: CompletionSeenState,
  currentOutcomes: ProjectOutcomeSignalsMap,
  projectKey: string,
  activeTarget: ActiveCompletionViewTarget,
): boolean {
  if (isViewingOutcomeTarget(projectKey, activeTarget)) {
    return false;
  }
  const currentFp = currentOutcomes[projectKey];
  if (!currentFp) {
    return false;
  }
  const seenFp = (seenState?.outcomes ?? {})[projectKey];
  if (seenFp === undefined) {
    return false;
  }
  return seenFp !== currentFp;
}

export function markProjectOutcomeSeen(
  prevSeen: CompletionSeenState,
  currentOutcomes: ProjectOutcomeSignalsMap,
  projectKey: string,
): CompletionSeenState {
  const currentFp = currentOutcomes[projectKey];
  const targetFp = currentFp ?? "";
  const prevOutcomes = prevSeen?.outcomes ?? {};
  if (prevOutcomes[projectKey] === targetFp) {
    return prevSeen;
  }
  return {
    outcomes: {
      ...prevOutcomes,
      [projectKey]: targetFp,
    },
    jobs: prevSeen?.jobs ?? {},
  };
}

export function reconcileCompletedJobsSeenState(
  prevSeen: CompletionSeenState,
  projectId: string,
  jobs: ReadonlyArray<CompletedJobRef>,
  viewedJobId: string | null = null,
): { nextSeen: CompletionSeenState; changed: boolean } {
  const prevJobsMap = prevSeen?.jobs ?? {};
  const prevProjJobs = prevJobsMap[projectId];
  const isColdStart = prevProjJobs === undefined;
  let changed = isColdStart;
  const nextProjJobs: Record<string, string> = isColdStart ? {} : { ...prevProjJobs };

  for (const job of jobs) {
    const fp = buildCompletedJobFingerprint(job);
    if (fp === null) {
      if (nextProjJobs[job.id] !== "") {
        nextProjJobs[job.id] = "";
        changed = true;
      }
      continue;
    }

    if (isColdStart || (viewedJobId !== null && job.id === viewedJobId)) {
      if (nextProjJobs[job.id] !== fp) {
        nextProjJobs[job.id] = fp;
        changed = true;
      }
    }
  }

  if (!changed) {
    return { nextSeen: prevSeen, changed: false };
  }

  return {
    nextSeen: {
      outcomes: prevSeen?.outcomes ?? {},
      jobs: {
        ...prevJobsMap,
        [projectId]: nextProjJobs,
      },
    },
    changed: true,
  };
}

export function isCompletedJobUnread(
  seenState: CompletionSeenState,
  projectId: string,
  job: CompletedJobRef,
): boolean {
  const fp = buildCompletedJobFingerprint(job);
  if (fp === null) {
    return false;
  }
  const projJobs = (seenState?.jobs ?? {})[projectId];
  if (!projJobs) {
    return false;
  }
  return projJobs[job.id] !== fp;
}

export function markCompletedJobSeen(
  prevSeen: CompletionSeenState,
  projectId: string,
  job: CompletedJobRef,
): CompletionSeenState {
  const fp = buildCompletedJobFingerprint(job);
  if (fp === null) {
    return prevSeen;
  }
  const prevJobsMap = prevSeen?.jobs ?? {};
  const prevProjJobs = prevJobsMap[projectId] ?? {};
  if (prevProjJobs[job.id] === fp) {
    return prevSeen;
  }
  return {
    outcomes: prevSeen?.outcomes ?? {},
    jobs: {
      ...prevJobsMap,
      [projectId]: {
        ...prevProjJobs,
        [job.id]: fp,
      },
    },
  };
}
