import {
  EXECUTION_PHASE_META,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  isBotMemberKind,
  isPreparingPhase,
  type ExecutionBucketCounts,
  type ExecutionPhase,
  type ExecutionTelemetry,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import type { WorkerLiveActivity } from "../api";
import type { OrgThreadV3 } from "../api-v3/threads";
import {
  DEFAULT_USER_DISPLAY_NAME_FALLBACK,
  DEFAULT_USER_ROLE_TITLE,
  resolveCurrentUserIdentity,
  type CurrentUserIdentityInput,
} from "../user-identity";
import type { CommMemberPrefs } from "./workspace-state";

export const SUPERVISOR_FALLBACK_KEY = "__supervisor__";

export const ACTIVE_WORKER_JOB_STATUSES: ReadonlySet<string> = new Set([
  "starting",
  "running",
  "ready_to_merge",
  "merging",
]);

export const EMPTY_EXECUTION_BUCKETS: ExecutionBucketCounts = Object.freeze({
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
});

export interface HonestWorkerBucketLabel {
  text: string;
  tone: "success" | "accent" | "warning" | "neutral";
}

export function formatHonestWorkerBucketLabel(
  buckets: Partial<ExecutionBucketCounts> | null | undefined,
): HonestWorkerBucketLabel | null {
  if (!buckets) return null;
  const running = buckets.running ?? 0;
  const preparing = buckets.preparing ?? 0;
  const executing = buckets.executing ?? 0;
  const waitingAuth = buckets.waitingAuth ?? 0;
  const waitingApproval = buckets.waitingApproval ?? 0;
  const retrying = buckets.retrying ?? 0;
  const queued = buckets.queued ?? 0;

  if (waitingAuth > 0 && running === 0) {
    return { text: `${waitingAuth} 待恢复认证`, tone: "warning" };
  }
  if (running > 0) {
    if (executing === 0 && preparing > 0) {
      return { text: `${preparing} 准备中`, tone: "accent" };
    }
    return {
      text:
        waitingAuth > 0
          ? `${running} 运行中 · ${waitingAuth} 待恢复认证`
          : `${running} 运行中`,
      tone: "success",
    };
  }
  if (waitingApproval > 0) {
    return { text: `${waitingApproval} 待确认`, tone: "warning" };
  }
  if (retrying > 0) {
    return { text: `${retrying} 等待重试`, tone: "warning" };
  }
  if (queued > 0) {
    return { text: `${queued} 排队中`, tone: "neutral" };
  }
  return null;
}

const LIVE_PHASE_SHORT_LABELS: Readonly<Record<string, string>> = {
  planning: "规划中",
  thinking: "思考中",
  running_tool: "调用工具",
  tool_running: "调用工具",
  editing: "编辑中",
  testing: "验证中",
  verifying: "校验中",
  starting: "启动中",
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

export type ChatFilterMode = "all" | "groups" | "bots" | "workers";
export type ChatSortMode = "recent" | "name";

export function isRunningWorkerStatus(
  status?: string | null,
  options?: {
    ticketStatus?: string | null;
    telemetry?: { phase?: ExecutionPhase | string | null } | null;
    recoveryState?: string | null;
    retainedReason?: string | null;
    lastError?: string | null;
    errorCategory?: string | null;
  },
): boolean {
  if (!status && !options?.ticketStatus && !options?.telemetry?.phase) {
    return false;
  }
  const phase = deriveExecutionPhaseFromLegacy({
    telemetry: options?.telemetry ?? null,
    ticketStatus: options?.ticketStatus ?? null,
    jobStatus: status ?? null,
    recoveryState: options?.recoveryState ?? null,
    retainedReason: options?.retainedReason ?? null,
    lastError: options?.lastError ?? null,
    errorCategory: options?.errorCategory ?? null,
  });
  return isActivelyExecutingPhase(phase);
}

export function formatRelativeCommTime(
  ts?: number | null,
  now: number = Date.now(),
): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMs = Math.max(0, now - ts);
  if (diffMs < MINUTE_MS) return "刚刚";
  if (diffMs < HOUR_MS) return `${Math.floor(diffMs / MINUTE_MS)}分钟`;
  if (diffMs < DAY_MS) return `${Math.floor(diffMs / HOUR_MS)}小时`;
  if (diffMs < MONTH_MS) return `${Math.floor(diffMs / DAY_MS)}天`;
  if (diffMs < YEAR_MS) return `${Math.floor(diffMs / MONTH_MS)}个月`;
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function stripInternalChatIds(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[（(\[]\s*(?:omsg|bturn)-[a-zA-Z0-9_-]+\s*[）)\]]/gi, " ")
    .replace(/\b(?:omsg|bturn)-[a-zA-Z0-9_-]+\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeRawToolOrEnvNoise(text: string): boolean {
  return (
    /^(?:Run\s+)?(?:env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)\s+)+(?:mcp_|npx|npm|node|vitest|tsc|git|bash|sh|zsh|python|curl)/i.test(
      text,
    ) ||
    /^(?:Run\s+)?(?:mcp_[a-z0-9_.-]+|tool_call\s*:|gs-worker[_\s])/i.test(text) ||
    /^(?:Run\s+)?(?:exit\s+plan\s+mode|enter\s+plan\s+mode|read_file|edit_file|write_file|run_command|batch_search|apply_edits|quick_outline|run_checks|invoke_subagent|send_message|update_steps|workspace_[a-z0-9_]+)\b/i.test(
      text,
    )
  );
}

function looksLikeShellOrCodeNoise(text: string): boolean {
  if (/<<-?\s*['"]?[A-Za-z_][A-Za-z0-9_]*['"]?/.test(text)) {
    return true;
  }
  if (
    /^(?:node|npm|npx|bash|sh|zsh|python3?|git|cd|ls|cat|rg|grep|sed|awk|curl|mkdir|rm|cp|mv)\s+(?:-|\/|\.|<<|['"`])/i.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /\b(?:const|let|var|function|require\(|console\.log\(|assert\.|process\.env|=>)\b/.test(
      text,
    )
  ) {
    return true;
  }
  return false;
}

const ENGLISH_REASONING_PREFIX_RE =
  /^(?:I\s+(?:will|should|need|am|can|have|'ll|'m)|Let\s+me|Let's|We\s+(?:should|need|will|can)|Now\s+(?:I|let|we)|First,\s+|Next,\s+|Currently\s+|Checking\s+|Inspecting\s+|Analyzing\s+|Reviewing\s+|Looking\s+at\b|Repository\s+|Available\s+tooling\b|The\s+(?:repository|project|workspace|codebase|file|build|test)\b|Based\s+on\b|To\s+(?:verify|check|inspect|fix|understand)\b)/i;

function isPredominantlyEnglishReasoning(text: string): boolean {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const asciiWordTokens = text
    .trim()
    .split(/\s+/)
    .filter((token) => /[A-Za-z]{2,}/.test(token));
  if (cjkCount < 2 && ENGLISH_REASONING_PREFIX_RE.test(text.trim())) {
    return true;
  }
  if (cjkCount < 2 && asciiWordTokens.length >= 4) {
    return true;
  }
  if (asciiWordTokens.length >= 6 && cjkCount < asciiWordTokens.length) {
    return true;
  }
  return false;
}

export function sanitizeSupervisorPreview(
  raw?: string | null,
  fallback = "总控调度会话",
): string {
  if (!raw) return fallback;
  const flattened = stripInternalChatIds(raw.replace(/\r?\n+/g, " "));
  if (looksLikeRawToolOrEnvNoise(flattened) || looksLikeShellOrCodeNoise(flattened)) {
    return "正在执行后台任务";
  }
  const cleaned = flattened
    .replace(/【[^】]*】(?:\s*\(\d+\))?/g, " ")
    .replace(/(?:^|\s)[-•·*]?\s*item:\d+\b/gi, " ")
    .replace(/\bitem:\d+\b/gi, " ")
    .replace(/^(?:Run\s+)?(?:mcp_[a-z0-9_.-]+|tool_call:\S+)\s*(?:[^\s\u4e00-\u9fa5]*\s*)*/gi, " ")
    .replace(/(?:^|\s)[-•·*]?\s*(?:暂无记录|暂无|无)(?=\s|$|[，。；,;])/g, " ")
    .replace(/[#*`>_~]+/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/^(?:[-•·*，,。；;：:\s])+/, "")
    .replace(/(?:[-•·*，,。；;：:\s])+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return fallback;
  }
  if (looksLikeRawToolOrEnvNoise(cleaned) || looksLikeShellOrCodeNoise(cleaned)) {
    return "正在执行后台任务";
  }
  if (isPredominantlyEnglishReasoning(cleaned)) {
    return "正在整理进度";
  }
  return cleaned;
}

export interface WorkerLiveActivityEntryLike {
  activity?: Partial<WorkerLiveActivity> | null;
  latestSnippet?: string | null;
}

export interface WorkerJobLike {
  id: string;
  projectId?: string;
  taskTitle?: string | null;
  title?: string | null;
  roleLabel?: string | null;
  status?: string | null;
  ticketStatus?: string | null;
  parentMemberId?: string | null;
  ownerMemberId?: string | null;
  assignedMemberId?: string | null;
  assigneeMemberId?: string | null;
  dispatcherMemberId?: string | null;
  requestedByMemberId?: string | null;
  createdByMemberId?: string | null;
  liveActivity?: Partial<WorkerLiveActivity> | null;
  telemetry?: ExecutionTelemetry | null;
  recovery?: { state?: string | null; reason?: string | null } | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  errorCategory?: string | null;
  errorSummary?: string | null;
  resultSummary?: string | null;
  startedAt?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  finishedAt?: number | null;
  archivedAt?: number | null;
}

export interface DagTaskLike {
  id: string;
  title: string;
  status: string;
  updatedAt?: number | null;
  createdAt?: number | null;
}

export interface BotChildWorkerItem {
  id: string;
  title: string;
  roleLabel: string;
  status: string;
  executionPhase: ExecutionPhase;
  telemetry?: ExecutionTelemetry | null;
  isRunning: boolean;
  isPreparing: boolean;
  isQueued: boolean;
  isWaitingAuth: boolean;
  isWaitingApproval: boolean;
  isRetrying: boolean;
  liveSummary: string;
  activityTimestamp: number;
  parentBotKey: string;
  attributedExplicitly: boolean;
}

export interface WorkerAttributionResult {
  parentBotKey: string;
  attributedExplicitly: boolean;
}

export function resolveWorkerParentMemberId(
  job: WorkerJobLike,
  botMemberIdSet: ReadonlySet<string>,
  supervisorKey: string,
): WorkerAttributionResult {
  const candidates: ReadonlyArray<string | null | undefined> = [
    job.parentMemberId,
    job.ownerMemberId,
    job.assignedMemberId,
    job.assigneeMemberId,
    job.dispatcherMemberId,
    job.requestedByMemberId,
    job.createdByMemberId,
  ];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed && botMemberIdSet.has(trimmed)) {
      return { parentBotKey: trimmed, attributedExplicitly: true };
    }
  }
  return { parentBotKey: supervisorKey, attributedExplicitly: false };
}

export interface GroupWorkersByParentBotInput {
  jobs: ReadonlyArray<WorkerJobLike>;
  dagTasks?: ReadonlyArray<DagTaskLike>;
  bots: ReadonlyArray<ProjectOrgMember>;
  supervisorKey: string;
  extraOwnerMemberIds?: ReadonlySet<string>;
  liveActivityByJobId?: Readonly<Record<string, WorkerLiveActivityEntryLike | undefined>>;
  telemetryByJobId?: Readonly<Record<string, ExecutionTelemetry | undefined>>;
}

export interface GroupedWorkersByParentBot {
  byBotKey: Record<string, BotChildWorkerItem[]>;
  runningCountByBotKey: Record<string, number>;
  bucketCountsByBotKey: Record<string, ExecutionBucketCounts>;
  allWorkers: BotChildWorkerItem[];
  totalWorkers: number;
  totalRunning: number;
  totalBuckets: ExecutionBucketCounts;
}

function buildWorkerLiveSummary(
  job: WorkerJobLike,
  live: Partial<WorkerLiveActivity> | null,
  latestSnippet: string | null,
  isRunning: boolean,
  executionPhase: ExecutionPhase,
  telemetry: ExecutionTelemetry | null,
): string {
  const phaseMeta = EXECUTION_PHASE_META[executionPhase];
  const pct = telemetry?.checkoutProgress?.percent;
  if (
    (executionPhase === "checking_out_files" || executionPhase === "downloading_lfs") &&
    typeof pct === "number" &&
    Number.isFinite(pct)
  ) {
    return `${phaseMeta.shortLabelZh} ${Math.round(pct)}%`;
  }
  if (executionPhase === "waiting_auth_recovery") return phaseMeta.shortLabelZh;
  if (executionPhase === "waiting_auto_retry") return phaseMeta.shortLabelZh;
  if (executionPhase === "waiting_user_approval") return phaseMeta.shortLabelZh;
  if (executionPhase === "waiting_schedule" || executionPhase === "waiting_executor") {
    return phaseMeta.shortLabelZh;
  }
  const toolTitle = live?.currentToolTitle?.trim();
  if (toolTitle && isRunning) return sanitizeSupervisorPreview(toolTitle);
  const snippet = latestSnippet?.trim();
  if (snippet && isRunning) return sanitizeSupervisorPreview(snippet);
  if (isPreparingPhase(executionPhase)) {
    return phaseMeta.labelZh;
  }
  const phase = live?.phase?.trim();
  if (phase && isRunning) return LIVE_PHASE_SHORT_LABELS[phase] ?? phaseMeta.shortLabelZh;
  if (!isRunning && job.resultSummary?.trim()) {
    return sanitizeSupervisorPreview(job.resultSummary.trim(), phaseMeta.shortLabelZh || "已完成");
  }
  if (isRunning) return phaseMeta.shortLabelZh || "实时会话";
  if (executionPhase === "completed") return "已完成";
  if (executionPhase === "failed") return "已失败";
  if (executionPhase === "canceled") return "已取消";
  return phaseMeta.shortLabelZh || "";
}

function workerSortRank(w: BotChildWorkerItem): number {
  if (w.isRunning) return 0;
  if (w.isWaitingAuth || w.isWaitingApproval) return 1;
  if (w.isRetrying || w.isQueued) return 2;
  return 3;
}

function compareWorkers(a: BotChildWorkerItem, b: BotChildWorkerItem): number {
  const rankDiff = workerSortRank(a) - workerSortRank(b);
  if (rankDiff !== 0) return rankDiff;
  if (b.activityTimestamp !== a.activityTimestamp) {
    return b.activityTimestamp - a.activityTimestamp;
  }
  return a.id.localeCompare(b.id);
}

export function groupWorkersByParentBot({
  jobs,
  dagTasks = [],
  bots,
  supervisorKey,
  extraOwnerMemberIds,
  liveActivityByJobId = {},
  telemetryByJobId = {},
}: GroupWorkersByParentBotInput): GroupedWorkersByParentBot {
  const knownOwnerIdSet = new Set<string>();
  for (const member of bots) {
    if (member.enabled && isBotMemberKind(member.kind)) {
      knownOwnerIdSet.add(member.memberId);
    }
  }
  if (extraOwnerMemberIds) {
    for (const ownerId of extraOwnerMemberIds) {
      const trimmed = ownerId?.trim();
      if (trimmed) knownOwnerIdSet.add(trimmed);
    }
  }
  if (supervisorKey && supervisorKey !== SUPERVISOR_FALLBACK_KEY) {
    knownOwnerIdSet.add(supervisorKey);
  }

  const byBotKey: Record<string, BotChildWorkerItem[]> = {
    [supervisorKey]: [],
  };
  for (const ownerId of knownOwnerIdSet) {
    if (!byBotKey[ownerId]) {
      byBotKey[ownerId] = [];
    }
  }

  const seen = new Set<string>();
  const allWorkers: BotChildWorkerItem[] = [];

  for (const job of jobs) {
    if (!job.id || job.archivedAt != null || seen.has(job.id)) continue;
    seen.add(job.id);
    const status = job.status ?? "done";
    const liveEntry = liveActivityByJobId[job.id];
    const live = liveEntry?.activity ?? job.liveActivity ?? null;
    const latestSnippet = liveEntry?.latestSnippet ?? null;
    const telemetry = telemetryByJobId[job.id] ?? job.telemetry ?? null;
    const executionPhase = deriveExecutionPhaseFromLegacy({
      telemetry,
      ticketStatus: job.ticketStatus ?? null,
      jobStatus: status,
      recoveryState: job.recoveryState ?? job.recovery?.state ?? null,
      retainedReason: job.retainedReason ?? job.recovery?.reason ?? null,
      lastError: job.lastError ?? null,
      liveActivity: live,
      errorCategory: job.errorCategory ?? null,
    });
    const isTerminalStatus =
      status === "done" ||
      status === "stopped" ||
      status === "canceled" ||
      status === "cancelled" ||
      status === "failed" ||
      job.ticketStatus === "merged" ||
      job.ticketStatus === "stopped" ||
      job.ticketStatus === "canceled" ||
      job.ticketStatus === "cancelled" ||
      job.ticketStatus === "failed";
    const isRunning = !isTerminalStatus && isActivelyExecutingPhase(executionPhase);
    const isPreparing = isPreparingPhase(executionPhase);
    const isQueued =
      executionPhase === "waiting_schedule" || executionPhase === "waiting_executor";
    const isWaitingAuth = executionPhase === "waiting_auth_recovery";
    const isWaitingApproval = executionPhase === "waiting_user_approval";
    const isRetrying = executionPhase === "waiting_auto_retry";
    const title = job.taskTitle?.trim() || job.title?.trim() || job.id;
    const activityTimestamp =
      job.finishedAt ??
      telemetry?.lastActivityAt ??
      live?.lastEventAt ??
      job.updatedAt ??
      job.startedAt ??
      job.createdAt ??
      0;
    const { parentBotKey, attributedExplicitly } = resolveWorkerParentMemberId(
      job,
      knownOwnerIdSet,
      supervisorKey,
    );
    const item: BotChildWorkerItem = {
      id: job.id,
      title,
      roleLabel: job.roleLabel?.trim() ?? "",
      status,
      executionPhase,
      telemetry,
      isRunning,
      isPreparing,
      isQueued,
      isWaitingAuth,
      isWaitingApproval,
      isRetrying,
      liveSummary: buildWorkerLiveSummary(
        job,
        live,
        latestSnippet,
        isRunning,
        executionPhase,
        telemetry,
      ),
      activityTimestamp,
      parentBotKey,
      attributedExplicitly,
    };
    if (!byBotKey[parentBotKey]) {
      byBotKey[parentBotKey] = [];
    }
    byBotKey[parentBotKey].push(item);
    allWorkers.push(item);
  }

  for (const task of dagTasks) {
    if (task.status !== "in_progress" || !task.id || seen.has(task.id)) continue;
    seen.add(task.id);
    const item: BotChildWorkerItem = {
      id: task.id,
      title: task.title?.trim() || task.id,
      roleLabel: "",
      status: "running",
      executionPhase: "executing",
      telemetry: null,
      isRunning: true,
      isPreparing: false,
      isQueued: false,
      isWaitingAuth: false,
      isWaitingApproval: false,
      isRetrying: false,
      liveSummary: "实时会话",
      activityTimestamp: task.updatedAt ?? task.createdAt ?? 0,
      parentBotKey: supervisorKey,
      attributedExplicitly: false,
    };
    if (!byBotKey[supervisorKey]) {
      byBotKey[supervisorKey] = [];
    }
    byBotKey[supervisorKey].push(item);
    allWorkers.push(item);
  }

  const runningCountByBotKey: Record<string, number> = {};
  const bucketCountsByBotKey: Record<string, ExecutionBucketCounts> = {};

  for (const [key, list] of Object.entries(byBotKey)) {
    list.sort(compareWorkers);
    const buckets = countExecutionBuckets(list.map((w) => w.executionPhase));
    bucketCountsByBotKey[key] = buckets;
    runningCountByBotKey[key] = buckets.running;
  }

  allWorkers.sort(compareWorkers);
  const totalBuckets = countExecutionBuckets(allWorkers.map((w) => w.executionPhase));

  return {
    byBotKey,
    runningCountByBotKey,
    bucketCountsByBotKey,
    allWorkers,
    totalWorkers: allWorkers.length,
    totalRunning: totalBuckets.running,
    totalBuckets,
  };
}

export interface ChatBotTreeNode {
  botKey: string;
  isSupervisor: boolean;
  displayName: string;
  member: ProjectOrgMember | null;
  homeThread: OrgThreadV3 | null;
  sessions: OrgThreadV3[];
  workers: BotChildWorkerItem[];
  runningWorkerCount: number;
  preparingWorkerCount: number;
  queuedWorkerCount: number;
  waitingAuthCount: number;
  waitingApprovalCount: number;
  retryingWorkerCount: number;
  workerBuckets: ExecutionBucketCounts;
  hasRunningActivity: boolean;
  unreadCount: number;
  latestActivityAt: number;
  latestSummary: string;
  pinned: boolean;
  muted: boolean;
  forceExpandForSearch: boolean;
  hasExpandableChildren: boolean;
}

export function hasBotExpandableSubtree(
  node: Pick<ChatBotTreeNode, "isSupervisor" | "sessions" | "workers">,
): boolean {
  return node.isSupervisor || node.sessions.length > 0 || node.workers.length > 0;
}

export interface SupervisorDispatchStateLike {
  status?: string | null;
  latestDigest?: string | null;
  activeGoal?: string | null;
  updatedAt?: number | null;
}

export interface PersonalAgentsTreeNode {
  memberId: string;
  member: ProjectOrgMember | null;
  displayName: string;
  roleTitle: string;
  avatar: Record<string, unknown> | null;
  avatarId: string | null;
  avatarTone: string | null;
  avatarUrl: string | null;
  workers: BotChildWorkerItem[];
  runningWorkerCount: number;
  preparingWorkerCount: number;
  queuedWorkerCount: number;
  waitingAuthCount: number;
  waitingApprovalCount: number;
  retryingWorkerCount: number;
  workerBuckets: ExecutionBucketCounts;
  hasRunningActivity: boolean;
  latestActivityAt: number;
  latestSummary: string;
  forceExpandForSearch: boolean;
  hasExpandableChildren: boolean;
}

export interface ActiveBotTurnLike {
  status?: string | null;
  turnId?: string | null;
  startedAt?: number | null;
}

export interface LatestBotTurnOutcomeLike {
  status?: string | null;
  turnId?: string | null;
  ts?: number | null;
}

export interface BuildChatSidebarModelInput {
  members: ReadonlyArray<ProjectOrgMember>;
  threads: ReadonlyArray<OrgThreadV3>;
  jobs: ReadonlyArray<WorkerJobLike>;
  personalAgentJobs?: ReadonlyArray<WorkerJobLike>;
  dagTasks?: ReadonlyArray<DagTaskLike>;
  supervisorDispatchState?: SupervisorDispatchStateLike | null;
  liveActivityByJobId?: Readonly<Record<string, WorkerLiveActivityEntryLike | undefined>>;
  telemetryByJobId?: Readonly<Record<string, ExecutionTelemetry | undefined>>;
  activeBotTurnsByThreadId?: Readonly<Record<string, ActiveBotTurnLike | undefined>>;
  latestTurnOutcomeByThreadId?: Readonly<Record<string, LatestBotTurnOutcomeLike | undefined>>;
  query?: string;
  filter?: ChatFilterMode;
  activeOnly?: boolean;
  sortMode?: ChatSortMode;
  memberPrefs?: Readonly<Record<string, CommMemberPrefs>>;
  currentMemberId?: string | null;
  currentUserId?: string | null;
  currentUser?: CurrentUserIdentityInput;
  now?: number;
}

export interface ChatSidebarModel {
  directorMember: ProjectOrgMember | null;
  supervisorKey: string;
  groups: OrgThreadV3[];
  totalGroupCount: number;
  showGroupsSection: boolean;
  botNodes: ChatBotTreeNode[];
  showBotsSection: boolean;
  humanMembers: ProjectOrgMember[];
  threadsByMemberId: Record<string, OrgThreadV3[]>;
  showHumansSection: boolean;
  myAgentsNode: PersonalAgentsTreeNode | null;
  showMyAgentsSection: boolean;
  totalWorkers: number;
  totalRunningWorkers: number;
  totalBuckets: ExecutionBucketCounts;
}

export function resolveDirectorMember(
  members: ReadonlyArray<ProjectOrgMember>,
): ProjectOrgMember | null {
  const enabledMembers = members.filter((m) => m.enabled);
  return (
    enabledMembers.find((m) => m.orgRole === "director" && isBotMemberKind(m.kind)) ??
    enabledMembers.find((m) => isBotMemberKind(m.kind)) ??
    null
  );
}

export function getMemberDmSessions(
  threads: ReadonlyArray<OrgThreadV3>,
  memberId: string,
): OrgThreadV3[] {
  return threads
    .filter(
      (t) =>
        (t.kind === "dm" || t.kind === "item") &&
        t.archivedAt == null &&
        ((t.participants ?? []).includes(memberId) || t.ownerMemberId === memberId),
    )
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

function isRunningThreadStatus(status?: OrgThreadV3["activeTurnStatus"] | string | null): boolean {
  return status === "running" || status === "queued";
}

/**
 * 判断一组线程中是否存在正在排队或执行中的 Bot 回合（与 buildChatSidebarModel 口径一致）。
 */
export function isAnyThreadTurnActive(
  threads: ReadonlyArray<OrgThreadV3 | null | undefined>,
  activeBotTurnsByThreadId?: Readonly<Record<string, ActiveBotTurnLike | undefined>>,
  latestTurnOutcomeByThreadId?: Readonly<Record<string, LatestBotTurnOutcomeLike | undefined>>,
): boolean {
  return threads.some((thread) => {
    if (!thread?.id) return false;
    const liveTurn = activeBotTurnsByThreadId?.[thread.id];
    if (liveTurn) return isRunningThreadStatus(liveTurn.status);
    const latestOutcome = latestTurnOutcomeByThreadId?.[thread.id];
    if (latestOutcome?.status) return isRunningThreadStatus(latestOutcome.status);
    return isRunningThreadStatus(thread.activeTurnStatus);
  });
}

export function computeEffectiveHumanPrefs(
  humanMembers: ReadonlyArray<ProjectOrgMember>,
  threadsByMemberId: Readonly<Record<string, OrgThreadV3[]>>,
  basePrefs: Readonly<Record<string, CommMemberPrefs>>,
  query: string,
): Record<string, CommMemberPrefs> {
  const q = query.trim().toLowerCase();
  if (!q) return { ...basePrefs };
  const expanded: Record<string, CommMemberPrefs> = { ...basePrefs };
  for (const member of humanMembers) {
    const hasSessionMatch = (threadsByMemberId[member.memberId] ?? []).some((s) =>
      `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
    );
    if (hasSessionMatch) {
      expanded[member.memberId] = {
        ...(expanded[member.memberId] ?? {}),
        expanded: true,
      };
    }
  }
  return expanded;
}

export function buildChatSidebarModel({
  members,
  threads,
  jobs,
  personalAgentJobs,
  dagTasks = [],
  supervisorDispatchState = null,
  liveActivityByJobId = {},
  telemetryByJobId = {},
  activeBotTurnsByThreadId,
  latestTurnOutcomeByThreadId,
  query = "",
  filter = "all",
  activeOnly = false,
  sortMode = "recent",
  memberPrefs = {},
  currentMemberId = null,
  currentUserId = null,
  currentUser,
}: BuildChatSidebarModelInput): ChatSidebarModel {
  const q = query.trim().toLowerCase();
  const enabledMembers = members.filter((m) => m.enabled);

  const effectiveUserId = currentUserId || currentUser?.id || null;
  const isSelf = (m: ProjectOrgMember) =>
    Boolean(
      (currentMemberId && m.memberId === currentMemberId) ||
        (effectiveUserId &&
          (m.userId === effectiveUserId || m.memberId === `user:${effectiveUserId}`)),
    );

  const directorMember = resolveDirectorMember(enabledMembers);
  const selfMember =
    enabledMembers.find((m) => !isBotMemberKind(m.kind) && isSelf(m)) ?? null;
  const selfMemberId =
    selfMember?.memberId ??
    currentMemberId ??
    (effectiveUserId ? `user:${effectiveUserId}` : null);

  const supervisorKey = directorMember?.memberId ?? SUPERVISOR_FALLBACK_KEY;
  const homeThread = threads.find((t) => t.kind === "home" && t.archivedAt == null) ?? null;

  const allBots = enabledMembers.filter((m) => isBotMemberKind(m.kind));
  const peerBots = allBots.filter(
    (m) => !isSelf(m) && (!directorMember || m.memberId !== directorMember.memberId),
  );

  // Merge personalAgentJobs + jobs, preferring explicit personal owner attribution without losing liveActivity
  const mergedJobs: WorkerJobLike[] = [];
  if (personalAgentJobs && personalAgentJobs.length > 0) {
    const baseById = new Map<string, WorkerJobLike>();
    for (const j of jobs) {
      if (j.id) baseById.set(j.id, j);
    }
    const seenPersonalIds = new Set<string>();
    for (const pj of personalAgentJobs) {
      if (!pj.id || seenPersonalIds.has(pj.id)) continue;
      seenPersonalIds.add(pj.id);
      const base = baseById.get(pj.id);
      mergedJobs.push({
        ...(base ?? {}),
        ...pj,
        ownerMemberId: pj.ownerMemberId ?? selfMemberId ?? base?.ownerMemberId ?? null,
        liveActivity: pj.liveActivity ?? base?.liveActivity ?? null,
      });
    }
    for (const j of jobs) {
      if (!j.id || seenPersonalIds.has(j.id)) continue;
      mergedJobs.push(j);
    }
  } else {
    mergedJobs.push(...jobs);
  }

  const groupedWorkers = groupWorkersByParentBot({
    jobs: mergedJobs,
    dagTasks,
    bots: allBots,
    supervisorKey,
    extraOwnerMemberIds: selfMemberId ? new Set([selfMemberId]) : undefined,
    liveActivityByJobId,
    telemetryByJobId,
  });

  const threadsByMemberId: Record<string, OrgThreadV3[]> = {};
  for (const member of enabledMembers) {
    threadsByMemberId[member.memberId] = getMemberDmSessions(threads, member.memberId);
  }

  const allActiveGroups = threads.filter((t) => t.kind === "channel" && t.archivedAt == null);
  const filteredGroups = allActiveGroups
    .filter((t) => {
      if (activeOnly && (t.unreadCount ?? 0) <= 0) return false;
      if (!q) return true;
      return `${t.title || ""} ${t.lastMessagePreview || ""}`.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (sortMode === "name") {
        return (a.title || "").localeCompare(b.title || "", "zh-CN");
      }
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });

  const isThreadBotTurnActive = (thread: OrgThreadV3 | null | undefined): boolean => {
    if (!thread?.id) return false;
    const liveTurn = activeBotTurnsByThreadId?.[thread.id];
    if (liveTurn) {
      return isRunningThreadStatus(liveTurn.status);
    }
    const latestOutcome = latestTurnOutcomeByThreadId?.[thread.id];
    if (latestOutcome?.status) {
      return isRunningThreadStatus(latestOutcome.status);
    }
    return isRunningThreadStatus(thread.activeTurnStatus);
  };

  const buildBotNode = (
    member: ProjectOrgMember | null,
    isSupervisor: boolean,
  ): ChatBotTreeNode | null => {
    const botKey = member?.memberId ?? SUPERVISOR_FALLBACK_KEY;
    const prefs = memberPrefs[botKey] ?? {};
    const displayName = member?.displayName?.trim() || "项目主管";
    const allSessions = member ? threadsByMemberId[member.memberId] ?? [] : [];
    const allNodeWorkers = groupedWorkers.byBotKey[botKey] ?? [];
    const nodeBuckets = groupedWorkers.bucketCountsByBotKey[botKey] ?? EMPTY_EXECUTION_BUCKETS;
    const runningWorkerCount = nodeBuckets.running;
    const hasRunningSession = allSessions.some((s) => isThreadBotTurnActive(s));
    const isDispatchRunning =
      isSupervisor &&
      Boolean(
        supervisorDispatchState?.status &&
          supervisorDispatchState.status !== "queued" &&
          supervisorDispatchState.status !== "waiting_network" &&
          ACTIVE_CHILD_SESSION_STATUSES.has(supervisorDispatchState.status),
      );
    const hasRunningHome =
      isSupervisor &&
      (isThreadBotTurnActive(homeThread) || isDispatchRunning);
    const hasRunningActivity = runningWorkerCount > 0 || hasRunningSession || hasRunningHome;
    const unreadCount =
      allSessions.reduce(
        (sum, s) => sum + (homeThread && s.id === homeThread.id ? 0 : s.unreadCount ?? 0),
        0,
      ) + (isSupervisor ? homeThread?.unreadCount ?? 0 : 0);

    if (filter === "workers" && allNodeWorkers.length === 0) {
      return null;
    }
    if (activeOnly && !hasRunningActivity && unreadCount <= 0) {
      return null;
    }

    const botMatchesQuery =
      !q ||
      `${displayName} ${member?.title ?? ""} ${isSupervisor ? "总控 项目主管 supervisor" : ""}`
        .toLowerCase()
        .includes(q);
    const matchingSessions = q
      ? allSessions.filter((s) =>
          `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
        )
      : allSessions;
    const matchingWorkers = q
      ? allNodeWorkers.filter((w) =>
          `${w.title} ${w.roleLabel} ${w.liveSummary}`.toLowerCase().includes(q),
        )
      : allNodeWorkers;

    if (q && !botMatchesQuery && matchingSessions.length === 0 && matchingWorkers.length === 0) {
      return null;
    }

    const visibleSessions = q && !botMatchesQuery ? matchingSessions : allSessions;
    const visibleWorkers = q && !botMatchesQuery ? matchingWorkers : allNodeWorkers;
    const forceExpandForSearch = Boolean(
      q && (matchingSessions.length > 0 || matchingWorkers.length > 0) && !botMatchesQuery,
    );

    const latestWorker = allNodeWorkers[0] ?? null;
    const latestSession = allSessions[0] ?? null;
    const latestActivityAt = Math.max(
      latestWorker?.activityTimestamp ?? 0,
      latestSession?.updatedAt ?? 0,
      isSupervisor ? homeThread?.updatedAt ?? 0 : 0,
      isSupervisor ? supervisorDispatchState?.updatedAt ?? 0 : 0,
    );

    let latestSummary: string;
    if (isSupervisor) {
      const topRunning = allNodeWorkers.find((w) => w.isRunning);
      const topAttention = allNodeWorkers.find((w) => w.isWaitingAuth || w.isWaitingApproval);
      const topWaiting = allNodeWorkers.find((w) => w.isRetrying || w.isQueued);
      if (topRunning) {
        if (runningWorkerCount > 1) {
          latestSummary = `${runningWorkerCount} 个 Agent 运行中 · ${topRunning.title}`;
        } else if (nodeBuckets.executing === 0 && nodeBuckets.preparing > 0) {
          latestSummary = `${topRunning.title} · ${topRunning.liveSummary || "准备中"}`;
        } else {
          latestSummary = topRunning.liveSummary
            ? `${topRunning.title} · ${topRunning.liveSummary}`
            : topRunning.title;
        }
      } else if (topAttention) {
        latestSummary = topAttention.liveSummary
          ? `${topAttention.title} · ${topAttention.liveSummary}`
          : topAttention.title;
      } else if (topWaiting) {
        latestSummary = topWaiting.liveSummary
          ? `${topWaiting.title} · ${topWaiting.liveSummary}`
          : topWaiting.title;
      } else if (hasRunningHome || hasRunningSession) {
        latestSummary = "正在输入…";
      } else {
        const candidates: Array<{ ts: number; text: string }> = [];
        if (homeThread?.lastMessagePreview?.trim()) {
          candidates.push({
            ts: homeThread.updatedAt ?? 0,
            text: homeThread.lastMessagePreview,
          });
        }
        if (latestSession?.lastMessagePreview?.trim()) {
          candidates.push({
            ts: latestSession.updatedAt ?? 0,
            text: latestSession.lastMessagePreview,
          });
        }
        const dispatchPreview =
          supervisorDispatchState?.latestDigest?.trim() ||
          supervisorDispatchState?.activeGoal?.trim() ||
          "";
        if (dispatchPreview) {
          candidates.push({
            ts: supervisorDispatchState?.updatedAt ?? 0,
            text: dispatchPreview,
          });
        }
        if (latestWorker?.title?.trim()) {
          candidates.push({
            ts: latestWorker.activityTimestamp ?? 0,
            text: latestWorker.title,
          });
        }
        candidates.sort((a, b) => b.ts - a.ts);
        latestSummary = sanitizeSupervisorPreview(candidates[0]?.text);
      }
    } else {
      const topRunning = allNodeWorkers.find((w) => w.isRunning);
      latestSummary =
        topRunning?.liveSummary ||
        topRunning?.title ||
        (hasRunningSession ? "正在输入…" : "") ||
        (latestSession?.lastMessagePreview?.trim()
          ? sanitizeSupervisorPreview(
              latestSession.lastMessagePreview,
              member?.title?.trim() || "AI 成员",
            )
          : "") ||
        latestSession?.title?.trim() ||
        latestWorker?.title ||
        member?.title?.trim() ||
        "AI 成员";
    }

    const hasExpandableChildren =
      isSupervisor || visibleSessions.length > 0 || visibleWorkers.length > 0;

    return {
      botKey,
      isSupervisor,
      displayName,
      member,
      homeThread: isSupervisor ? homeThread : null,
      sessions: visibleSessions,
      workers: visibleWorkers,
      runningWorkerCount,
      preparingWorkerCount: nodeBuckets.preparing,
      queuedWorkerCount: nodeBuckets.queued,
      waitingAuthCount: nodeBuckets.waitingAuth,
      waitingApprovalCount: nodeBuckets.waitingApproval,
      retryingWorkerCount: nodeBuckets.retrying,
      workerBuckets: nodeBuckets,
      hasRunningActivity,
      unreadCount,
      latestActivityAt,
      latestSummary,
      pinned: Boolean(prefs.pinned),
      muted: Boolean(prefs.muted),
      forceExpandForSearch,
      hasExpandableChildren,
    };
  };

  const botNodes: ChatBotTreeNode[] = [];
  if (filter === "all" || filter === "bots" || filter === "workers") {
    const supervisorNode = buildBotNode(directorMember, true);
    if (supervisorNode) {
      botNodes.push(supervisorNode);
    }
    const peerNodes = peerBots
      .map((bot) => buildBotNode(bot, false))
      .filter((node): node is ChatBotTreeNode => node !== null)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (sortMode === "recent") {
          if (a.hasRunningActivity !== b.hasRunningActivity) {
            return a.hasRunningActivity ? -1 : 1;
          }
          if (b.latestActivityAt !== a.latestActivityAt) {
            return b.latestActivityAt - a.latestActivityAt;
          }
        }
        return a.displayName.localeCompare(b.displayName, "zh-CN");
      });
    botNodes.push(...peerNodes);
  }

  const baseHumans = enabledMembers.filter(
    (m) => !isBotMemberKind(m.kind) && !isSelf(m),
  );
  const humanMembers =
    filter === "all" || filter === "bots"
      ? baseHumans
          .filter((member) => {
            const memSessions = threadsByMemberId[member.memberId] ?? [];
            if (activeOnly) {
              const hasUnread = memSessions.some((s) => (s.unreadCount ?? 0) > 0);
              const hasRunning = memSessions.some((s) =>
                isRunningThreadStatus(s.activeTurnStatus),
              );
              if (!hasUnread && !hasRunning) return false;
            }
            if (!q) return true;
            if (`${member.displayName} ${member.title ?? ""}`.toLowerCase().includes(q)) {
              return true;
            }
            return memSessions.some((s) =>
              `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
            );
          })
          .sort((a, b) => {
            const pa = memberPrefs[a.memberId]?.pinned ? 0 : 1;
            const pb = memberPrefs[b.memberId]?.pinned ? 0 : 1;
            if (pa !== pb) return pa - pb;
            if (sortMode === "recent") {
              const ta = threadsByMemberId[a.memberId]?.[0]?.updatedAt ?? 0;
              const tb = threadsByMemberId[b.memberId]?.[0]?.updatedAt ?? 0;
              if (tb !== ta) return tb - ta;
            }
            return a.displayName.localeCompare(b.displayName, "zh-CN");
          })
      : [];

  let myAgentsNode: PersonalAgentsTreeNode | null = null;
  if (selfMemberId && (filter === "all" || filter === "bots" || filter === "workers")) {
    const allPersonalWorkers = groupedWorkers.byBotKey[selfMemberId] ?? [];
    const personalBuckets =
      groupedWorkers.bucketCountsByBotKey[selfMemberId] ?? EMPTY_EXECUTION_BUCKETS;
    const identity = currentUser ? resolveCurrentUserIdentity(currentUser) : null;
    const displayName =
      identity?.displayName ||
      selfMember?.displayName?.trim() ||
      DEFAULT_USER_DISPLAY_NAME_FALLBACK;
    const roleTitle =
      currentUser?.roleTitle?.trim() ||
      selfMember?.title?.trim() ||
      identity?.roleTitle ||
      DEFAULT_USER_ROLE_TITLE;
    const mergedAvatar: Record<string, unknown> | null = identity
      ? {
          ...(selfMember?.avatar ?? {}),
          presetId: identity.avatar.presetId,
          avatarId: identity.avatar.presetId,
          ...(identity.avatar.tone ? { tone: identity.avatar.tone, avatarTone: identity.avatar.tone } : {}),
          ...(identity.avatar.customUrl
            ? { customUrl: identity.avatar.customUrl, avatarUrl: identity.avatar.customUrl }
            : {}),
        }
      : selfMember?.avatar ?? null;

    const baseWorkers = activeOnly
      ? allPersonalWorkers.filter((w) => w.isRunning)
      : allPersonalWorkers;
    const visibleBuckets = activeOnly
      ? countExecutionBuckets(baseWorkers.map((w) => w.executionPhase))
      : personalBuckets;

    const passesFilter = filter !== "workers" || allPersonalWorkers.length > 0;
    const passesActiveOnly = !activeOnly || baseWorkers.length > 0;
    const groupTitleMatchesQuery =
      !q || "我的会话 我发起的会话".toLowerCase().includes(q);
    const matchingWorkers = q
      ? baseWorkers.filter((w) =>
          `${w.title} ${w.roleLabel} ${w.liveSummary}`.toLowerCase().includes(q),
        )
      : baseWorkers;
    const passesQuery = !q || groupTitleMatchesQuery || matchingWorkers.length > 0;

    if (passesFilter && passesActiveOnly && passesQuery) {
      const visibleWorkers = q && !groupTitleMatchesQuery ? matchingWorkers : baseWorkers;
      const topRunning = visibleWorkers.find((w) => w.isRunning) ?? null;
      const latestWorker = visibleWorkers[0] ?? null;
      let latestSummary = "";
      if (visibleBuckets.running > 1 && topRunning) {
        latestSummary = `${visibleBuckets.running} 个运行中 · ${topRunning.title}`;
      } else if (topRunning) {
        latestSummary = topRunning.liveSummary
          ? `${topRunning.title} · ${topRunning.liveSummary}`
          : topRunning.title;
      } else if (latestWorker) {
        latestSummary = latestWorker.liveSummary
          ? `${latestWorker.title} · ${latestWorker.liveSummary}`
          : latestWorker.title;
      }
      myAgentsNode = {
        memberId: selfMemberId,
        member: selfMember,
        displayName,
        roleTitle,
        avatar: mergedAvatar,
        avatarId: identity?.avatarId ?? null,
        avatarTone: identity?.avatar.tone ?? null,
        avatarUrl: identity?.avatarUrl ?? null,
        workers: visibleWorkers,
        runningWorkerCount: visibleBuckets.running,
        preparingWorkerCount: visibleBuckets.preparing,
        queuedWorkerCount: visibleBuckets.queued,
        waitingAuthCount: visibleBuckets.waitingAuth,
        waitingApprovalCount: visibleBuckets.waitingApproval,
        retryingWorkerCount: visibleBuckets.retrying,
        workerBuckets: visibleBuckets,
        hasRunningActivity: visibleBuckets.running > 0,
        latestActivityAt: latestWorker?.activityTimestamp ?? 0,
        latestSummary,
        forceExpandForSearch: Boolean(q && !groupTitleMatchesQuery && matchingWorkers.length > 0),
        hasExpandableChildren: visibleWorkers.length > 0,
      };
    }
  }

  return {
    directorMember,
    supervisorKey,
    groups: filteredGroups,
    totalGroupCount: allActiveGroups.length,
    showGroupsSection: (filter === "all" || filter === "groups") && filteredGroups.length > 0,
    botNodes,
    showBotsSection:
      (filter === "all" || filter === "bots" || filter === "workers") && botNodes.length > 0,
    humanMembers,
    threadsByMemberId,
    showHumansSection: (filter === "all" || filter === "bots") && humanMembers.length > 0,
    myAgentsNode,
    showMyAgentsSection: Boolean(myAgentsNode),
    totalWorkers: groupedWorkers.totalWorkers,
    totalRunningWorkers: groupedWorkers.totalRunning,
    totalBuckets: groupedWorkers.totalBuckets,
  };
}

export interface ResolveBotNodeExpandedOptions {
  explicitExpanded?: boolean;
  isActiveBot: boolean;
  hasRunningWorker: boolean;
  forceExpandForSearch: boolean;
  filterWorkersOnly: boolean;
  hasExpandableChildren?: boolean;
}

export const CHILD_SESSION_INITIAL_LIMIT = 3;
export const CHILD_SESSION_PAGE_STEP = 5;

export const ACTIVE_CHILD_SESSION_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "working",
  "running",
  "starting",
  "in_progress",
  "ready_to_merge",
  "merging",
]);

export interface ChildSessionLike {
  id: string;
  isActive?: boolean | null;
  isRunning?: boolean | null;
  status?: string | null;
  activeTurnStatus?: string | null;
  timestamp?: number | null;
  activityTimestamp?: number | null;
  updatedAt?: number | null;
  finishedAt?: number | null;
  createdAt?: number | null;
}

export function isChildSessionActive(item: ChildSessionLike): boolean {
  if (typeof item.isActive === "boolean") return item.isActive;
  if (typeof item.isRunning === "boolean") return item.isRunning;
  if (item.activeTurnStatus && ACTIVE_CHILD_SESSION_STATUSES.has(item.activeTurnStatus)) {
    return true;
  }
  if (item.status && ACTIVE_CHILD_SESSION_STATUSES.has(item.status)) {
    return true;
  }
  return false;
}

export function getChildSessionTimestamp(item: ChildSessionLike): number {
  const candidates = [
    item.timestamp,
    item.activityTimestamp,
    item.finishedAt,
    item.updatedAt,
    item.createdAt,
  ];
  for (const val of candidates) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return 0;
}

export interface VisibleChildSessionsSlice<T extends ChildSessionLike> {
  visible: T[];
  activeCount: number;
  visibleHistoryCount: number;
  totalHistoryCount: number;
  hiddenCount: number;
  hasMore: boolean;
  nextIncrement: number;
}

/**
 * 子会话列表渐进展开规则（R6 Track 3）：
 * 1. 活动中的子会话全部完整展示；
 * 2. 若活动子会话数 < 3，以最近历史按时间倒序补足至总计最多 3 条；若 >= 3 则历史暂折叠；
 * 3. 剩余历史每次点击「查看更多」递增 +5 条；
 * 4. 若 activeSessionId 指向更早的历史子会话，自动保持该条可见且不重复渲染。
 */
export function sliceVisibleChildSessions<T extends ChildSessionLike>(
  sessions: ReadonlyArray<T>,
  extraHistoryCount = 0,
  activeSessionId?: string | null,
): VisibleChildSessionsSlice<T> {
  const indexed = sessions.map((item, index) => ({
    item,
    index,
    active: isChildSessionActive(item),
    ts: getChildSessionTimestamp(item),
  }));

  const sortByRecency = (
    a: { ts: number; index: number },
    b: { ts: number; index: number },
  ) => (b.ts !== a.ts ? b.ts - a.ts : a.index - b.index);

  const activeItems = indexed.filter((e) => e.active).sort(sortByRecency).map((e) => e.item);
  const historyItems = indexed.filter((e) => !e.active).sort(sortByRecency).map((e) => e.item);

  const baseHistoryQuota =
    activeItems.length < CHILD_SESSION_INITIAL_LIMIT
      ? CHILD_SESSION_INITIAL_LIMIT - activeItems.length
      : 0;
  const safeExtra =
    Number.isFinite(extraHistoryCount) && extraHistoryCount > 0
      ? Math.floor(extraHistoryCount)
      : 0;
  const historyLimit = Math.min(historyItems.length, baseHistoryQuota + safeExtra);
  const visibleHistory = historyItems.slice(0, historyLimit);

  if (activeSessionId) {
    const selectedIdx = historyItems.findIndex((item) => item.id === activeSessionId);
    if (selectedIdx >= historyLimit) {
      visibleHistory.push(historyItems[selectedIdx]!);
    }
  }

  const visible = [...activeItems, ...visibleHistory];
  const hiddenCount = Math.max(0, historyItems.length - visibleHistory.length);
  return {
    visible,
    activeCount: activeItems.length,
    visibleHistoryCount: visibleHistory.length,
    totalHistoryCount: historyItems.length,
    hiddenCount,
    hasMore: hiddenCount > 0,
    nextIncrement: Math.min(CHILD_SESSION_PAGE_STEP, hiddenCount),
  };
}

export type BotChildSessionEntry =
  | {
      kind: "thread";
      id: string;
      isActive: boolean;
      timestamp: number;
      thread: OrgThreadV3;
    }
  | {
      kind: "worker";
      id: string;
      isActive: boolean;
      timestamp: number;
      worker: BotChildWorkerItem;
    };

export function buildBotChildSessions(
  sessions: ReadonlyArray<OrgThreadV3>,
  workers: ReadonlyArray<BotChildWorkerItem>,
): BotChildSessionEntry[] {
  const entries: BotChildSessionEntry[] = [];
  for (const thread of sessions) {
    entries.push({
      kind: "thread",
      id: thread.id,
      isActive: isRunningThreadStatus(thread.activeTurnStatus),
      timestamp: thread.updatedAt ?? thread.createdAt ?? 0,
      thread,
    });
  }
  for (const worker of workers) {
    entries.push({
      kind: "worker",
      id: worker.id,
      isActive: worker.isRunning,
      timestamp: worker.activityTimestamp ?? 0,
      worker,
    });
  }
  return entries;
}

export function buildBotChildSessionSlice(
  sessions: ReadonlyArray<OrgThreadV3>,
  workers: ReadonlyArray<BotChildWorkerItem>,
  extraHistoryCount = 0,
  activeChildId?: string | null,
): {
  combined: BotChildSessionEntry[];
  slice: VisibleChildSessionsSlice<BotChildSessionEntry>;
} {
  const combined = buildBotChildSessions(sessions, workers);
  const slice = sliceVisibleChildSessions(combined, extraHistoryCount, activeChildId);
  return { combined, slice };
}

export interface BotChildSectionSlices {
  threadSlice: VisibleChildSessionsSlice<Extract<BotChildSessionEntry, { kind: "thread" }>>;
  workerSlice: VisibleChildSessionsSlice<Extract<BotChildSessionEntry, { kind: "worker" }>>;
}

export function buildBotChildSectionSlices(
  sessions: ReadonlyArray<OrgThreadV3>,
  workers: ReadonlyArray<BotChildWorkerItem>,
  options?: {
    extraThreadHistory?: number;
    extraWorkerHistory?: number;
    activeThreadId?: string | null;
    activeWorkerId?: string | null;
  },
): BotChildSectionSlices {
  const threadEntries: Array<Extract<BotChildSessionEntry, { kind: "thread" }>> = sessions.map(
    (thread) => ({
      kind: "thread",
      id: thread.id,
      isActive: isRunningThreadStatus(thread.activeTurnStatus),
      timestamp: thread.updatedAt ?? thread.createdAt ?? 0,
      thread,
    }),
  );
  const workerEntries: Array<Extract<BotChildSessionEntry, { kind: "worker" }>> = workers.map(
    (worker) => ({
      kind: "worker",
      id: worker.id,
      isActive: worker.isRunning,
      timestamp: worker.activityTimestamp ?? 0,
      worker,
    }),
  );
  return {
    threadSlice: sliceVisibleChildSessions(
      threadEntries,
      options?.extraThreadHistory ?? 0,
      options?.activeThreadId ?? null,
    ),
    workerSlice: sliceVisibleChildSessions(
      workerEntries,
      options?.extraWorkerHistory ?? 0,
      options?.activeWorkerId ?? null,
    ),
  };
}

export function resolveBotNodeExpanded({
  explicitExpanded,
  isActiveBot,
  hasRunningWorker,
  forceExpandForSearch,
  filterWorkersOnly,
  hasExpandableChildren = true,
}: ResolveBotNodeExpandedOptions): boolean {
  if (!hasExpandableChildren) return false;
  if (forceExpandForSearch) return true;
  if (typeof explicitExpanded === "boolean") return explicitExpanded;
  return isActiveBot || hasRunningWorker || filterWorkersOnly;
}
