import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  clampProgressPct,
  computePhaseSummaries,
  computeProjectProgressSummary,
  deriveTaskLifecycleStage,
  resolveProjectMilestoneSummary,
  type BotTurn,
  type DirectorDailyDigest,
  type GanttZoomLevel,
  type OrgProjectCostSummary,
  type ProjectOrgMember,
  type ProjectProgressSummary,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemPriority,
} from "@gamestudio/protocol";
import { api, type ProjectDispatchState, type TaskReportRecord } from "../api";
import { useOptionalStudio } from "../store";
import { selectKeyTasks } from "./key-tasks";
import { buildProjectActivity, type ActivityEntry } from "./project-activity";
import type { BoardView } from "./workspace-state";

export type BoardSidebarQuickFilter =
  | "none"
  | "needs_you"
  | "due_soon"
  | "running"
  | "unassigned";

export type BoardLifecycleFilter = "all" | "active" | "stale";
export type BoardGanttGroupMode = "none" | "phase" | "member";

export interface BoardFilterState {
  quickFilter: BoardSidebarQuickFilter;
  lifecycleFilter: BoardLifecycleFilter;
  stageFilter: "all" | TaskLifecycleStage;
  searchQuery: string;
  memberFilter: string;
  priorityFilter: "all" | WorkItemPriority;
  phaseFilter: string;
  milestoneOnly: boolean;
  expandLinkedTickets: boolean;
  ganttZoom: GanttZoomLevel;
  ganttGroupBy: BoardGanttGroupMode;
  ganttShowDeps: boolean;
  ganttCascadeDownstream: boolean;
  depHighlightCritical: boolean;
  depBlockedOnly: boolean;
  createRequestSeq: number;
  batchCleanupRequestSeq: number;
  archivedToggleRequestSeq: number;
  ganttJumpTodayRequestSeq: number;
  ganttToggleUnscheduledRequestSeq: number;
  depToggleAddRequestSeq: number;
}

const DEFAULT_FILTER_STATE: BoardFilterState = {
  quickFilter: "none",
  lifecycleFilter: "all",
  stageFilter: "all",
  searchQuery: "",
  memberFilter: "all",
  priorityFilter: "all",
  phaseFilter: "all",
  milestoneOnly: false,
  expandLinkedTickets: false,
  ganttZoom: "week",
  ganttGroupBy: "none",
  ganttShowDeps: true,
  ganttCascadeDownstream: false,
  depHighlightCritical: true,
  depBlockedOnly: false,
  createRequestSeq: 0,
  batchCleanupRequestSeq: 0,
  archivedToggleRequestSeq: 0,
  ganttJumpTodayRequestSeq: 0,
  ganttToggleUnscheduledRequestSeq: 0,
  depToggleAddRequestSeq: 0,
};

const filterStoreByProject = new Map<string, BoardFilterState>();
const filterListeners = new Set<() => void>();

function emitFilterChange() {
  for (const l of filterListeners) l();
}

function getProjectFilterState(projectId: string): BoardFilterState {
  if (!projectId) return DEFAULT_FILTER_STATE;
  return filterStoreByProject.get(projectId) ?? DEFAULT_FILTER_STATE;
}

function patchProjectFilterState(
  projectId: string,
  updater: (prev: BoardFilterState) => BoardFilterState,
): void {
  if (!projectId) return;
  const prev = getProjectFilterState(projectId);
  filterStoreByProject.set(projectId, updater(prev));
  emitFilterChange();
}

export function setBoardQuickFilter(
  projectId: string,
  quickFilter: BoardSidebarQuickFilter,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    quickFilter: prev.quickFilter === quickFilter ? "none" : quickFilter,
  }));
}

export function setBoardQuickFilterExact(
  projectId: string,
  quickFilter: BoardSidebarQuickFilter,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    quickFilter,
  }));
}

export function setBoardLifecycleFilter(
  projectId: string,
  lifecycleFilter: BoardLifecycleFilter,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    lifecycleFilter,
  }));
}

export function setBoardStageFilter(
  projectId: string,
  stageFilter: "all" | TaskLifecycleStage,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    stageFilter,
  }));
}

export function setBoardSearchQuery(projectId: string, searchQuery: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    searchQuery,
  }));
}

export function setBoardMemberFilter(projectId: string, memberFilter: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    memberFilter,
  }));
}

export function setBoardPriorityFilter(
  projectId: string,
  priorityFilter: "all" | WorkItemPriority,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    priorityFilter,
  }));
}

export function setBoardPhaseFilter(projectId: string, phaseFilter: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    phaseFilter,
  }));
}

export function setBoardMilestoneOnly(projectId: string, milestoneOnly: boolean): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    milestoneOnly,
  }));
}

export function setBoardExpandLinkedTickets(
  projectId: string,
  expandLinkedTickets: boolean,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    expandLinkedTickets,
  }));
}

export function setBoardGanttOptions(
  projectId: string,
  patch: Partial<
    Pick<
      BoardFilterState,
      "ganttZoom" | "ganttGroupBy" | "ganttShowDeps" | "ganttCascadeDownstream"
    >
  >,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    ...patch,
  }));
}

export function setBoardDependencyOptions(
  projectId: string,
  patch: Partial<Pick<BoardFilterState, "depHighlightCritical" | "depBlockedOnly">>,
): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    ...patch,
  }));
}

export function clearBoardSidebarFilters(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    quickFilter: "none",
    phaseFilter: "all",
  }));
}

export function clearAllBoardFilters(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    quickFilter: "none",
    lifecycleFilter: "all",
    stageFilter: "all",
    searchQuery: "",
    memberFilter: "all",
    priorityFilter: "all",
    phaseFilter: "all",
    milestoneOnly: false,
    expandLinkedTickets: false,
    depHighlightCritical: true,
    depBlockedOnly: false,
  }));
}

export function countActiveBoardFilters(
  state: BoardFilterState,
  boardView: BoardView,
): number {
  let count = 0;
  if (state.quickFilter !== "none") count += 1;
  if (state.lifecycleFilter !== "all") count += 1;
  if (state.stageFilter !== "all") count += 1;
  if (state.priorityFilter !== "all") count += 1;
  if (state.memberFilter !== "all") count += 1;
  if (state.phaseFilter !== "all") count += 1;
  if (state.milestoneOnly) count += 1;
  if ((boardView === "kanban" || boardView === "list") && state.expandLinkedTickets) {
    count += 1;
  }
  if (boardView === "dependency") {
    if (state.depBlockedOnly) count += 1;
    if (!state.depHighlightCritical) count += 1;
  }
  if (boardView === "gantt") {
    if (state.ganttGroupBy !== "none") count += 1;
    if (state.ganttCascadeDownstream) count += 1;
    if (!state.ganttShowDeps) count += 1;
  }
  return count;
}

export function requestBoardCreateWorkItem(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    createRequestSeq: prev.createRequestSeq + 1,
  }));
}

export function requestBoardBatchCleanup(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    batchCleanupRequestSeq: prev.batchCleanupRequestSeq + 1,
  }));
}

export function requestBoardArchivedToggle(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    archivedToggleRequestSeq: prev.archivedToggleRequestSeq + 1,
  }));
}

export function requestBoardGanttJumpToday(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    ganttJumpTodayRequestSeq: prev.ganttJumpTodayRequestSeq + 1,
  }));
}

export function requestBoardGanttToggleUnscheduled(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    ganttToggleUnscheduledRequestSeq: prev.ganttToggleUnscheduledRequestSeq + 1,
  }));
}

export function requestBoardDepToggleAdd(projectId: string): void {
  patchProjectFilterState(projectId, (prev) => ({
    ...prev,
    depToggleAddRequestSeq: prev.depToggleAddRequestSeq + 1,
  }));
}

export function resetBoardUiState(): void {
  filterStoreByProject.clear();
  emitFilterChange();
}

export function useBoardFilterState(projectId: string): BoardFilterState {
  return useSyncExternalStore(
    (onStoreChange) => {
      filterListeners.add(onStoreChange);
      return () => filterListeners.delete(onStoreChange);
    },
    () => getProjectFilterState(projectId),
    () => DEFAULT_FILTER_STATE,
  );
}

export interface ProjectOverviewStatusCounts {
  planned: number;
  in_progress: number;
  needs_you: number;
  waiting_blocked: number;
  done: number;
}

export interface MilestoneSummaryData {
  id: string | null;
  title: string;
  isFallback: boolean;
  dueAt: number | null;
  doneCount: number;
  totalCount: number;
  progressPct: number;
}

export interface PhaseSummary {
  name: string;
  total: number;
  done: number;
  progressPct: number;
}

export interface MemberActivitySummary {
  memberId: string;
  displayName: string;
  kind: string;
  title?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  activeCount: number;
  doneCount: number;
  needsYouCount: number;
  isRunning: boolean;
}

export interface QuickFilterCounts {
  needs_you: number;
  due_soon: number;
  running: number;
  unassigned: number;
}

export interface ProjectOverviewData {
  milestone: MilestoneSummaryData;
  progressSummary: ProjectProgressSummary;
  statusCounts: ProjectOverviewStatusCounts;
  keyTasks: WorkItem[];
  recentReports: TaskReportRecord[];
  memberActivity: MemberActivitySummary[];
  activity: ActivityEntry[];
  digest: DirectorDailyDigest | null;
  todaySpendUsd: number | null;
  phases: PhaseSummary[];
  quickFilterCounts: QuickFilterCounts;
  scheduledCount: number;
  dependencyCount: number;
  workItems: WorkItem[];
  members: ProjectOrgMember[];
  dispatchState: ProjectDispatchState | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export interface UseProjectOverviewDataOptions {
  /**
   * Whether to fetch secondary endpoints (task-reports, director digest, bot turns, org costs).
   * Sidebar/lightweight callers should pass `false` to avoid redundant requests.
   */
  includeSecondary?: boolean;
}

const WEEK_MS = 7 * 86_400_000;

interface CachedSnapshot {
  key: string;
  hasSecondary: boolean;
  workItems: WorkItem[];
  members: ProjectOrgMember[];
  dispatchState: ProjectDispatchState | null;
  reports: TaskReportRecord[];
  digest: DirectorDailyDigest | null;
  turns: BotTurn[];
  costs: OrgProjectCostSummary | null;
  error: string | null;
  fetchedAt: number;
}

const snapshotCache = new Map<string, CachedSnapshot>();
const inflightByProject = new Map<string, { includeSecondary: boolean; promise: Promise<CachedSnapshot> }>();
const cacheListeners = new Set<() => void>();

function notifyCacheListeners() {
  for (const fn of cacheListeners) fn();
}

export function clearProjectOverviewCache(projectId?: string): void {
  if (projectId) {
    snapshotCache.delete(projectId);
    inflightByProject.delete(projectId);
  } else {
    snapshotCache.clear();
    inflightByProject.clear();
  }
  notifyCacheListeners();
}

function getQaBoardState(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search).get("qaBoardState");
  } catch {
    return null;
  }
}

function isQaForcedLoading(): boolean {
  return getQaBoardState() === "loading";
}

function isQaForcedEmpty(): boolean {
  return getQaBoardState() === "empty";
}

function isQaForcedError(): boolean {
  return getQaBoardState() === "error";
}

async function fetchSnapshot(
  projectId: string,
  versionKey: string,
  includeSecondary: boolean,
): Promise<CachedSnapshot> {
  const corePromises = [
    typeof api.listWorkItems === "function"
      ? api.listWorkItems(projectId)
      : Promise.resolve({ items: [] as WorkItem[] }),
    typeof api.listProjectOrgMembers === "function"
      ? api.listProjectOrgMembers(projectId)
      : Promise.resolve({ members: [] as ProjectOrgMember[] }),
    typeof api.getProjectDispatch === "function"
      ? api.getProjectDispatch(projectId)
      : Promise.resolve(null),
  ] as const;

  const secondaryPromises = includeSecondary
    ? ([
        typeof api.listProjectTaskReports === "function"
          ? api.listProjectTaskReports(projectId)
          : Promise.resolve({ reports: [] as TaskReportRecord[] }),
        typeof api.getDirectorDailyDigest === "function"
          ? api.getDirectorDailyDigest(projectId)
          : Promise.resolve({ digest: null as DirectorDailyDigest | null }),
        typeof api.listProjectBotTurns === "function"
          ? api.listProjectBotTurns(projectId, 20)
          : Promise.resolve({ turns: [] as BotTurn[] }),
        typeof api.getProjectOrgCosts === "function"
          ? api.getProjectOrgCosts(projectId, 1)
          : Promise.resolve(null),
      ] as const)
    : null;

  const [wiRes, membersRes, dispatchRes] = await Promise.allSettled(corePromises);
  const secondaryResults = secondaryPromises ? await Promise.allSettled(secondaryPromises) : null;
  const reportsRes = secondaryResults?.[0] ?? null;
  const digestRes = secondaryResults?.[1] ?? null;
  const turnsRes = secondaryResults?.[2] ?? null;
  const costsRes = secondaryResults?.[3] ?? null;

  let error: string | null = null;
  if (wiRes.status === "rejected") {
    const reason = wiRes.reason;
    error = reason instanceof Error ? reason.message : "加载工作项失败";
  }

  const prev = snapshotCache.get(projectId);
  const workItems =
    wiRes.status === "fulfilled" && Array.isArray(wiRes.value?.items)
      ? wiRes.value.items
      : error
        ? []
        : (prev?.workItems ?? []);
  const members =
    membersRes.status === "fulfilled" && Array.isArray(membersRes.value?.members)
      ? membersRes.value.members
      : (prev?.members ?? []);
  const dispatchState =
    dispatchRes.status === "fulfilled" && dispatchRes.value
      ? dispatchRes.value
      : (prev?.dispatchState ?? null);
  const reports =
    reportsRes && reportsRes.status === "fulfilled" && Array.isArray(reportsRes.value?.reports)
      ? reportsRes.value.reports
      : (prev?.reports ?? []);
  const digest =
    digestRes && digestRes.status === "fulfilled" && digestRes.value && "digest" in digestRes.value
      ? (digestRes.value.digest ?? null)
      : (prev?.digest ?? null);
  const turns =
    turnsRes && turnsRes.status === "fulfilled" && Array.isArray(turnsRes.value?.turns)
      ? turnsRes.value.turns
      : (prev?.turns ?? []);
  const costs =
    costsRes && costsRes.status === "fulfilled" && costsRes.value
      ? (costsRes.value as OrgProjectCostSummary)
      : (prev?.costs ?? null);

  const next: CachedSnapshot = {
    key: versionKey,
    hasSecondary: includeSecondary || (prev?.key === versionKey && Boolean(prev?.hasSecondary)),
    workItems,
    members,
    dispatchState,
    reports,
    digest,
    turns,
    costs,
    error,
    fetchedAt: Date.now(),
  };
  snapshotCache.set(projectId, next);
  return next;
}

function readAvatarField(avatar: Record<string, unknown> | undefined, keys: string[]): string | null {
  if (!avatar || typeof avatar !== "object") return null;
  for (const k of keys) {
    const v = avatar[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export function computeOverview(
  snapshot: CachedSnapshot | undefined,
  loading: boolean,
  refresh: () => Promise<void>,
): ProjectOverviewData {
  const now = Date.now();
  const workItems = (snapshot?.workItems ?? []).filter((it) => it.archivedAt == null);
  const members = snapshot?.members ?? [];
  const reports = snapshot?.reports ?? [];
  const digest = snapshot?.digest ?? null;
  const turns = snapshot?.turns ?? [];

  const statusCounts: ProjectOverviewStatusCounts = {
    planned: 0,
    in_progress: 0,
    needs_you: 0,
    waiting_blocked: 0,
    done: 0,
  };

  let scheduledCount = 0;
  let dependencyCount = 0;
  const quickFilterCounts: QuickFilterCounts = {
    needs_you: 0,
    due_soon: 0,
    running: 0,
    unassigned: 0,
  };

  for (const it of workItems) {
    const derived = deriveTaskLifecycleStage({
      status: it.status,
      lifecycleStage: it.lifecycleStage,
      actualStartAt: it.actualStartAt,
      archivedAt: it.archivedAt,
      needsYouPayload: it.needsYouPayload,
      linkedTickets: it.linkedTickets,
      hasPlan: it.hasPlan,
      explorePlanIds: it.explorePlanIds,
      reportCount: it.reportCount,
    });
    const closed = derived.stage === "completed";
    if (derived.stage === "backlog" || derived.stage === "planning") {
      statusCounts.planned += 1;
    } else if (derived.stage === "executing" || derived.stage === "reviewing") {
      statusCounts.in_progress += 1;
    } else if (closed) {
      statusCounts.done += 1;
    }
    if (derived.needsYou) {
      statusCounts.needs_you += 1;
      quickFilterCounts.needs_you += 1;
    }
    if (derived.exception === "blocked" || derived.exception === "failed") {
      statusCounts.waiting_blocked += 1;
    }

    if (it.startAt != null || it.dueAt != null) scheduledCount += 1;
    dependencyCount += it.dependsOnItemIds?.length ?? 0;

    if (!closed && it.dueAt != null && it.dueAt <= now + WEEK_MS) quickFilterCounts.due_soon += 1;
    if (derived.stage === "executing") quickFilterCounts.running += 1;
    if (!closed && !it.assigneeMemberId) quickFilterCounts.unassigned += 1;
  }

  const progressSummary = computeProjectProgressSummary(workItems);

  // Pick nearest unfinished explicit milestone, or fallback to all items.
  const selectedMilestone = resolveProjectMilestoneSummary(workItems);
  let milestone: MilestoneSummaryData;
  if (selectedMilestone) {
    milestone = {
      id: selectedMilestone.item.id,
      title: selectedMilestone.item.title,
      isFallback: false,
      dueAt: selectedMilestone.item.dueAt ?? null,
      doneCount: selectedMilestone.doneCount,
      totalCount: selectedMilestone.totalCount,
      progressPct: selectedMilestone.progressPct,
    };
  } else {
    const nonCanceled = workItems.filter((it) => it.status !== "canceled");
    const doneCount = nonCanceled.filter((it) => it.status === "done").length;
    const totalCount = nonCanceled.length;
    milestone = {
      id: null,
      title: "未设里程碑 · 按全部工作项统计",
      isFallback: true,
      dueAt: null,
      doneCount,
      totalCount,
      progressPct: totalCount > 0 ? clampProgressPct((doneCount / totalCount) * 100) : 0,
    };
  }

  const phases: PhaseSummary[] = computePhaseSummaries(workItems).map(
    ({ name, total, done, progressPct }) => ({
      name,
      total,
      done,
      progressPct,
    }),
  );

  const runningJobOwners = new Set<string>();
  for (const job of snapshot?.dispatchState?.jobs ?? []) {
    if (job.status === "running" || job.status === "starting") {
      if (job.roleLabel) runningJobOwners.add(job.roleLabel);
    }
  }

  const memberActivity: MemberActivitySummary[] = members.map((pm) => {
    const assigned = workItems.filter((it) => it.assigneeMemberId === pm.memberId);
    const activeCount = assigned.filter((it) => it.status !== "done" && it.status !== "canceled").length;
    const doneCount = assigned.filter((it) => it.status === "done").length;
    const needsYouCount = assigned.filter((it) => it.status === "needs_you").length;
    const isRunning =
      assigned.some((it) => it.status === "in_progress") ||
      runningJobOwners.has(pm.displayName) ||
      turns.some((t) => t.memberId === pm.memberId && t.status === "running");
    return {
      memberId: pm.memberId,
      displayName: pm.displayName,
      kind: pm.kind,
      title: pm.title,
      avatarId: readAvatarField(pm.avatar, ["avatarId", "presetId"]),
      avatarUrl: readAvatarField(pm.avatar, ["customUrl", "avatarUrl", "url"]),
      activeCount,
      doneCount,
      needsYouCount,
      isRunning,
    };
  });

  const recentReports = reports
    .slice()
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 5);

  const activity = buildProjectActivity({
    reports: recentReports,
    workItems,
    digest,
    turns,
    limit: 12,
  });

  const todaySpendUsd =
    snapshot?.costs && typeof snapshot.costs.totalCostUsd === "number"
      ? snapshot.costs.totalCostUsd
      : typeof snapshot?.dispatchState?.metrics?.totalCostUsd === "number"
        ? snapshot.dispatchState.metrics.totalCostUsd
        : null;

  return {
    milestone,
    progressSummary,
    statusCounts,
    keyTasks: selectKeyTasks(workItems, now, 5),
    recentReports,
    memberActivity,
    activity,
    digest,
    todaySpendUsd,
    phases,
    quickFilterCounts,
    scheduledCount,
    dependencyCount,
    workItems,
    members,
    dispatchState: snapshot?.dispatchState ?? null,
    loading,
    error: snapshot?.error ?? null,
    refresh,
  };
}

export function useProjectOverviewData(
  projectId: string,
  options?: UseProjectOverviewDataOptions,
): ProjectOverviewData {
  const includeSecondary = options?.includeSecondary ?? true;
  const studio = useOptionalStudio();
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const orgMembersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;
  const versionKey = `${dispatchVersion}:${workItemsVersion}:${orgMembersVersion}`;

  const [, setTick] = useState(0);
  const [loading, setLoading] = useState<boolean>(() => {
    if (!projectId) return false;
    if (isQaForcedEmpty() || isQaForcedError()) return false;
    if (isQaForcedLoading()) return true;
    const cached = snapshotCache.get(projectId);
    return !cached || cached.key !== versionKey || (includeSecondary && !cached.hasSecondary);
  });

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    cacheListeners.add(listener);
    return () => {
      cacheListeners.delete(listener);
    };
  }, []);

  const load = useCallback(
    async (force = false) => {
      if (!projectId) return;
      if (isQaForcedEmpty() || isQaForcedError()) {
        setLoading(false);
        return;
      }
      if (isQaForcedLoading()) {
        setLoading(true);
        return;
      }
      const cached = snapshotCache.get(projectId);
      const cacheValid =
        cached && cached.key === versionKey && (!includeSecondary || cached.hasSecondary);
      if (!force && cacheValid) {
        setLoading(false);
        return;
      }
      setLoading(true);
      let inflight = inflightByProject.get(projectId);
      if (!inflight || force || (includeSecondary && !inflight.includeSecondary)) {
        const promise = fetchSnapshot(projectId, versionKey, includeSecondary).finally(() => {
          const current = inflightByProject.get(projectId);
          if (current?.promise === promise) {
            inflightByProject.delete(projectId);
          }
          notifyCacheListeners();
        });
        inflight = { includeSecondary, promise };
        inflightByProject.set(projectId, inflight);
      }
      try {
        await inflight.promise;
      } finally {
        setLoading(false);
      }
    },
    [includeSecondary, projectId, versionKey],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const refresh = useCallback(async () => {
    await load(true);
  }, [load]);

  if (isQaForcedEmpty()) {
    return computeOverview(undefined, false, refresh);
  }
  if (isQaForcedError()) {
    return {
      ...computeOverview(undefined, false, refresh),
      error: "网络连接超时，无法加载项目工作项",
    };
  }
  const snapshot = projectId ? snapshotCache.get(projectId) : undefined;
  return computeOverview(snapshot, loading || isQaForcedLoading(), refresh);
}
