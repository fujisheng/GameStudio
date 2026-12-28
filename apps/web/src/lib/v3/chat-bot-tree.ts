import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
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
  "queued",
  "starting",
  "running",
  "needs_input",
  "ready_to_merge",
  "merging",
  "merge_blocked",
]);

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

export function isRunningWorkerStatus(status?: string | null): boolean {
  return Boolean(status && ACTIVE_WORKER_JOB_STATUSES.has(status));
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

export function sanitizeSupervisorPreview(raw?: string | null): string {
  if (!raw) return "总控调度会话";
  const cleaned = raw
    .replace(/【[^】]*】(?:\s*\(\d+\))?/g, " ")
    .replace(/(?:^|\s)-\s*item:\d+\b/gi, " ")
    .replace(/\bitem:\d+\b/gi, " ")
    .replace(/[#*`>_~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "总控调度会话";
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
  parentMemberId?: string | null;
  ownerMemberId?: string | null;
  assignedMemberId?: string | null;
  assigneeMemberId?: string | null;
  dispatcherMemberId?: string | null;
  requestedByMemberId?: string | null;
  createdByMemberId?: string | null;
  liveActivity?: Partial<WorkerLiveActivity> | null;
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
  isRunning: boolean;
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
}

export interface GroupedWorkersByParentBot {
  byBotKey: Record<string, BotChildWorkerItem[]>;
  runningCountByBotKey: Record<string, number>;
  allWorkers: BotChildWorkerItem[];
  totalWorkers: number;
  totalRunning: number;
}

function buildWorkerLiveSummary(
  job: WorkerJobLike,
  live: Partial<WorkerLiveActivity> | null,
  latestSnippet: string | null,
  isRunning: boolean,
): string {
  const toolTitle = live?.currentToolTitle?.trim();
  if (toolTitle) return toolTitle;
  const snippet = latestSnippet?.trim();
  if (snippet) return snippet;
  const phase = live?.phase?.trim();
  if (phase) return LIVE_PHASE_SHORT_LABELS[phase] ?? phase;
  if (!isRunning && job.resultSummary?.trim()) return job.resultSummary.trim();
  if (job.status === "queued") return "排队中";
  if (isRunning) return "实时会话";
  if (job.status === "done") return "已完成";
  if (job.status === "failed") return "已失败";
  if (job.status === "stopped") return "已停止";
  return "";
}

function compareWorkers(a: BotChildWorkerItem, b: BotChildWorkerItem): number {
  if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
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
    const isRunning = isRunningWorkerStatus(status);
    const liveEntry = liveActivityByJobId[job.id];
    const live = liveEntry?.activity ?? job.liveActivity ?? null;
    const latestSnippet = liveEntry?.latestSnippet ?? null;
    const title = job.taskTitle?.trim() || job.title?.trim() || job.id;
    const activityTimestamp =
      job.finishedAt ??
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
      isRunning,
      liveSummary: buildWorkerLiveSummary(job, live, latestSnippet, isRunning),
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
      isRunning: true,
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
  let totalRunning = 0;

  for (const [key, list] of Object.entries(byBotKey)) {
    list.sort(compareWorkers);
    const runningCount = list.reduce((sum, w) => sum + (w.isRunning ? 1 : 0), 0);
    runningCountByBotKey[key] = runningCount;
    totalRunning += runningCount;
  }

  allWorkers.sort(compareWorkers);

  return {
    byBotKey,
    runningCountByBotKey,
    allWorkers,
    totalWorkers: allWorkers.length,
    totalRunning,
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
  hasRunningActivity: boolean;
  latestActivityAt: number;
  latestSummary: string;
  forceExpandForSearch: boolean;
  hasExpandableChildren: boolean;
}

export interface BuildChatSidebarModelInput {
  members: ReadonlyArray<ProjectOrgMember>;
  threads: ReadonlyArray<OrgThreadV3>;
  jobs: ReadonlyArray<WorkerJobLike>;
  personalAgentJobs?: ReadonlyArray<WorkerJobLike>;
  dagTasks?: ReadonlyArray<DagTaskLike>;
  supervisorDispatchState?: SupervisorDispatchStateLike | null;
  liveActivityByJobId?: Readonly<Record<string, WorkerLiveActivityEntryLike | undefined>>;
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

function isRunningThreadStatus(status?: OrgThreadV3["activeTurnStatus"]): boolean {
  return status === "running" || status === "queued";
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

  const isSelf = (m: ProjectOrgMember) =>
    Boolean(
      (currentMemberId && m.memberId === currentMemberId) ||
        (currentUserId && m.userId === currentUserId),
    );

  const directorMember = resolveDirectorMember(enabledMembers);
  const selfMember =
    enabledMembers.find((m) => !isBotMemberKind(m.kind) && isSelf(m)) ?? null;
  const selfMemberId =
    selfMember?.memberId ??
    (personalAgentJobs && personalAgentJobs.length > 0 && currentMemberId
      ? currentMemberId
      : null);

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

  const buildBotNode = (
    member: ProjectOrgMember | null,
    isSupervisor: boolean,
  ): ChatBotTreeNode | null => {
    const botKey = member?.memberId ?? SUPERVISOR_FALLBACK_KEY;
    const prefs = memberPrefs[botKey] ?? {};
    const displayName = member?.displayName?.trim() || "项目主管";
    const allSessions = member ? threadsByMemberId[member.memberId] ?? [] : [];
    const allNodeWorkers = groupedWorkers.byBotKey[botKey] ?? [];
    const runningWorkerCount = groupedWorkers.runningCountByBotKey[botKey] ?? 0;
    const hasRunningSession = allSessions.some((s) => isRunningThreadStatus(s.activeTurnStatus));
    const isDispatchRunning =
      isSupervisor &&
      Boolean(
        supervisorDispatchState?.status &&
          ACTIVE_CHILD_SESSION_STATUSES.has(supervisorDispatchState.status),
      );
    const hasRunningHome =
      isSupervisor &&
      (isRunningThreadStatus(homeThread?.activeTurnStatus) || isDispatchRunning);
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
      if (topRunning) {
        if (runningWorkerCount > 1) {
          latestSummary = `${runningWorkerCount} 个 Agent 运行中 · ${topRunning.title}`;
        } else {
          latestSummary = topRunning.liveSummary
            ? `${topRunning.title} · ${topRunning.liveSummary}`
            : topRunning.title;
        }
      } else if (hasRunningHome) {
        latestSummary = homeThread?.lastMessagePreview?.trim()
          ? sanitizeSupervisorPreview(homeThread.lastMessagePreview)
          : "主管处理中…";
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
        latestSession?.lastMessagePreview?.trim() ||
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
    const runningPersonalCount = groupedWorkers.runningCountByBotKey[selfMemberId] ?? 0;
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

    const passesFilter = filter !== "workers" || allPersonalWorkers.length > 0;
    const passesActiveOnly = !activeOnly || runningPersonalCount > 0;
    const selfMatchesQuery =
      !q ||
      `${displayName} ${roleTitle} 我的 AI Agents`.toLowerCase().includes(q);
    const matchingWorkers = q
      ? allPersonalWorkers.filter((w) =>
          `${w.title} ${w.roleLabel} ${w.liveSummary}`.toLowerCase().includes(q),
        )
      : allPersonalWorkers;
    const passesQuery = !q || selfMatchesQuery || matchingWorkers.length > 0;

    if (passesFilter && passesActiveOnly && passesQuery) {
      const visibleWorkers = q && !selfMatchesQuery ? matchingWorkers : allPersonalWorkers;
      const topRunning = allPersonalWorkers.find((w) => w.isRunning) ?? null;
      const latestWorker = allPersonalWorkers[0] ?? null;
      let latestSummary = "我的 AI Agents";
      if (runningPersonalCount > 1 && topRunning) {
        latestSummary = `${runningPersonalCount} 个运行中 · ${topRunning.title}`;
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
        runningWorkerCount: runningPersonalCount,
        hasRunningActivity: runningPersonalCount > 0,
        latestActivityAt: latestWorker?.activityTimestamp ?? 0,
        latestSummary,
        forceExpandForSearch: Boolean(q && !selfMatchesQuery && matchingWorkers.length > 0),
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
  "queued",
  "starting",
  "in_progress",
  "needs_input",
  "ready_to_merge",
  "merging",
  "merge_blocked",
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
