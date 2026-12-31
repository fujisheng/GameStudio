import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  countExecutionBuckets,
  isBotMemberKind,
  type ExecutionBucketCounts,
  type Project,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, STUDIO_GLOBAL_SCOPE_ID } from "../api";
import {
  createMemberSession,
  notifyCommThreadsChanged,
  type OrgThreadV3,
} from "../api-v3/threads";
import {
  listMemberAgents,
  memberAgentRecordToWorkerJobLike,
  subscribeMemberAgentsChanged,
  type MemberAgentRecord,
  type SpawnMemberAgentsResponse,
} from "../api-v3/member-agents";
import { useOptionalRightDockActions } from "../right-dock";
import { useOptionalStudio } from "../store";
import { filterProjectNeedsYouItems } from "./needs-you";
import {
  DEFAULT_USER_DISPLAY_NAME_FALLBACK,
  DEFAULT_USER_ROLE_TITLE,
  resolveCurrentUserIdentity,
} from "../user-identity";
import {
  CHILD_SESSION_PAGE_STEP,
  EMPTY_EXECUTION_BUCKETS,
  buildBotChildSectionSlices,
  buildBotChildSessionSlice,
  buildChatSidebarModel,
  computeEffectiveHumanPrefs,
  formatRelativeCommTime,
  isAnyThreadTurnActive,
  resolveBotNodeExpanded,
  sanitizeSupervisorPreview,
  sliceVisibleChildSessions,
  type BotChildSessionEntry,
  type BotChildWorkerItem,
  type ChatBotTreeNode,
  type ChatFilterMode,
  type ChatSidebarModel,
  type ChatSortMode,
  type PersonalAgentsTreeNode,
  type VisibleChildSessionsSlice,
  type WorkerJobLike,
} from "./chat-bot-tree";
import { getProjectEngineLabel } from "./project-presentation";
import {
  fromGlobalCommInlineTarget,
  fromProjectCommSelection,
  upsertScopedCommThread,
  useScopedCommData,
  type CommScope,
  type ScopedCommSlice,
  type ScopedCommSnapshot,
  type UnifiedCommSelection,
} from "./use-scoped-comm-data";
import { useOptionalWorkspaceV3 } from "./workspace-context";
import {
  setAllProjectsCommSubView,
  setGlobalCommTarget,
  useAllProjectsInlineState,
} from "./workspace-scope";
import {
  readCommPrefs,
  writeCommPrefs,
  type CommMemberPrefs,
  type CommSelection,
} from "./workspace-state";

export interface CommBotTreeItemVM {
  projectId: string;
  node: ChatBotTreeNode;
  member: ProjectOrgMember | null;
  isBot: boolean;
  isSupervisor: boolean;
  prefs: CommMemberPrefs;
  isExpanded: boolean;
  canExpand: boolean;
  isMainChatActive: boolean;
  isBotRowHighlighted: boolean;
  selectedThreadId?: string;
  activeWorkerId?: string;
  timeText: string;
  showPendingDot: boolean;
  showUnreadDot: boolean;
  childSlice: VisibleChildSessionsSlice<BotChildSessionEntry>;
  threadSlice: VisibleChildSessionsSlice<Extract<BotChildSessionEntry, { kind: "thread" }>>;
  workerSlice: VisibleChildSessionsSlice<Extract<BotChildSessionEntry, { kind: "worker" }>>;
  onSelectMain: () => void;
  onSelectSession: (threadId: string) => void;
  onSelectWorker: (workerId: string) => void;
  onToggleExpand: () => void;
  onExpandMoreChildren: () => void;
  onExpandMoreThreads: () => void;
  onOpenProfile: (tab: "profile" | "memory" | "config") => void;
  onNewSession: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onRequestRemove?: () => void;
}

export interface SpawnMemberAgentModalTarget {
  projectId: string;
  projectName?: string;
  availableProjects?: ReadonlyArray<{ id: string; name: string }>;
  memberId: string;
  memberDisplayName: string;
  memberRoleTitle?: string;
}

export interface GlobalPersonalSessionEntry {
  kind: "worker";
  id: string;
  isActive: boolean;
  timestamp: number;
  projectId: string;
  projectName: string;
  memberId: string;
  worker: BotChildWorkerItem;
}

export interface GlobalMySessionsVM {
  memberId: string | null;
  displayName: string;
  roleTitle: string;
  totalCount: number;
  runningCount: number;
  workerBuckets: ExecutionBucketCounts;
  sessionSlice: VisibleChildSessionsSlice<GlobalPersonalSessionEntry>;
  activeSessionKey: string | null;
  canSpawn: boolean;
  onSelectSession: (projectId: string, workerId: string) => void;
  onExpandMore: () => void;
  onOpenSpawnModal: () => void;
}

export interface CommPersonalAgentsItemVM {
  projectId: string;
  node: PersonalAgentsTreeNode;
  prefs: CommMemberPrefs;
  isExpanded: boolean;
  canExpand: boolean;
  hasActiveChildWorker: boolean;
  activeWorkerId?: string;
  timeText: string;
  workerSlice: VisibleChildSessionsSlice<Extract<BotChildSessionEntry, { kind: "worker" }>>;
  onToggleExpand: () => void;
  onSelectWorker: (workerId: string) => void;
  onExpandMoreWorkers: () => void;
  onOpenSpawnModal: () => void;
}

export interface CommGroupItemVM {
  group: OrgThreadV3;
  isActive: boolean;
  timeText: string;
  hasUnread: boolean;
  onSelect: () => void;
}

export interface GlobalCommProjectTreeVM {
  project: Project;
  slice: ScopedCommSlice | undefined;
  isExpanded: boolean;
  isProjectSupervisorActive: boolean;
  isRunning: boolean;
  engineLabel: string;
  memberItems: CommBotTreeItemVM[];
  myAgentsItem: CommPersonalAgentsItemVM | null;
  groups: OrgThreadV3[];
  totalRunningWorkers: number;
  workerBuckets: ExecutionBucketCounts;
  hasChildMatch: boolean;
  onSelectProjectSupervisor: () => void;
  onToggleProjectExpand: () => void;
  onOpenGroup: (threadId: string) => void;
}

export interface CommTreeViewModelOptions {
  projects?: ReadonlyArray<Project>;
  externalMembers?: ReadonlyArray<ProjectOrgMember>;
  externalThreads?: ReadonlyArray<OrgThreadV3>;
  externalDirectorMember?: ProjectOrgMember | null;
  includeMembersThreadsFetch?: boolean;
  includeJobsFetch?: boolean;
  mode?: "desktop" | "mobile" | "global";
  defaultExpandProjectsCount?: number;
  onOpenCreateGroup?: () => void;
  onSelectInlineItem?: () => void;
  onSelectionNavigate?: (selection: UnifiedCommSelection) => void;
  onThreadsMutated?: (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => void;
  onReload?: () => void;
}

export interface GlobalBotItemVM {
  member: ProjectOrgMember;
  isActive: boolean;
  hasUnread: boolean;
  hasRunningActivity: boolean;
  timeText: string;
  summary: string;
  onSelect: () => void;
}

export interface GlobalGroupItemVM {
  group: OrgThreadV3;
  isActive: boolean;
  hasUnread: boolean;
  timeText: string;
  onSelect: () => void;
}

export interface CommTreeViewModel {
  scope: CommScope;
  selection: UnifiedCommSelection;
  projectSelection: CommSelection;
  inComm: boolean;
  scopedData: ScopedCommSnapshot;
  sidebarModel: ChatSidebarModel;
  effectiveDirector: ProjectOrgMember | null;
  enabledMembers: ProjectOrgMember[];
  query: string;
  setQuery: (next: string) => void;
  filter: ChatFilterMode;
  setFilter: (next: ChatFilterMode) => void;
  filterLabel: string;
  activeOnly: boolean;
  setActiveOnly: (next: boolean | ((prev: boolean) => boolean)) => void;
  sortMode: ChatSortMode;
  setSortMode: (next: ChatSortMode) => void;
  toggleSortMode: () => void;
  commMemberPrefs: Record<string, CommMemberPrefs>;
  effectiveHumanPrefs: Record<string, CommMemberPrefs>;
  updateCommMemberPref: (
    memberId: string,
    patch: Partial<CommMemberPrefs>,
    targetProjectId?: string,
  ) => void;
  projectNeedsYouCount: number;
  focusedWorkerJobId: string | null;
  botItems: CommBotTreeItemVM[];
  myAgentsItem: CommPersonalAgentsItemVM | null;
  globalMySessions: GlobalMySessionsVM | null;
  groupItems: CommGroupItemVM[];
  globalMembers: ProjectOrgMember[];
  globalBotItems: GlobalBotItemVM[];
  globalGroupItems: GlobalGroupItemVM[];
  createGlobalGroupOpen: boolean;
  setCreateGlobalGroupOpen: (open: boolean) => void;
  addGlobalBotOpen: boolean;
  setAddGlobalBotOpen: (open: boolean) => void;
  openGlobalMember: (memberId: string, threadId?: string) => void;
  openGlobalGroup: (threadId: string) => void;
  handleGlobalGroupCreated: (created: OrgThreadV3) => void;
  handleGlobalBotCreated: (member: ProjectOrgMember) => void;
  projectGroups: GlobalCommProjectTreeVM[];
  noSearchMatches: boolean;
  addMemberOpen: boolean;
  setAddMemberOpen: (open: boolean) => void;
  handleMemberAdded: () => void;
  spawnAgentTarget: SpawnMemberAgentModalTarget | null;
  openSpawnAgentModal: (target: SpawnMemberAgentModalTarget) => void;
  closeSpawnAgentModal: () => void;
  handleMemberAgentsSpawned: (
    result: SpawnMemberAgentsResponse,
    opts?: { openFirstAgent?: boolean; projectId?: string },
  ) => Promise<void>;
  localCreateGroupOpen: boolean;
  setLocalCreateGroupOpen: (open: boolean) => void;
  handleCreateGroupClick: () => void;
  handleGroupCreated: (created: OrgThreadV3) => void;
  removeTarget: ProjectOrgMember | null;
  setRemoveTarget: (member: ProjectOrgMember | null) => void;
  confirmRemoveMember: () => Promise<void>;
  openGlobalChat: () => void;
  openSupervisor: (targetProjectId?: string) => void;
  openGroup: (threadId: string, targetProjectId?: string) => void;
  openMember: (memberId: string, threadId?: string, targetProjectId?: string) => void;
  openWorker: (workerId: string, targetProjectId?: string) => void;
  handleOpenMemberProfile: (
    member: ProjectOrgMember,
    initialTab: "profile" | "memory" | "config",
    targetProjectId?: string,
  ) => void;
  handleCreateMemberSession: (
    member: ProjectOrgMember,
    targetProjectId?: string,
  ) => Promise<void>;
  expandMoreChildren: (key: string) => void;
}

export function useCommTreeViewModel(
  scope: CommScope,
  options: CommTreeViewModelOptions = {},
): CommTreeViewModel {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const inlineState = useAllProjectsInlineState();

  const mode = options.mode ?? (scope.kind === "global" ? "global" : "desktop");
  const isGlobal = scope.kind === "global";
  const projectId = scope.kind === "project" ? scope.projectId : "";
  const projects = options.projects ?? [];
  const commTarget = inlineState.commTarget;

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ChatFilterMode>("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [sortMode, setSortMode] = useState<ChatSortMode>("recent");
  const [extraHistoryByKey, setExtraHistoryByKey] = useState<Record<string, number>>({});
  const [extraThreadHistoryByKey, setExtraThreadHistoryByKey] = useState<Record<string, number>>({});
  const [extraPersonalHistoryByKey, setExtraPersonalHistoryByKey] = useState<Record<string, number>>({});
  const [extraGlobalPersonalHistory, setExtraGlobalPersonalHistory] = useState(0);
  const [globalPersonalAgentsByProject, setGlobalPersonalAgentsByProject] = useState<
    Record<string, MemberAgentRecord[]>
  >({});
  const [globalAgentsRev, setGlobalAgentsRev] = useState(0);
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const autoExpandedProjectsRef = useRef(false);
  const [localSelection, setLocalSelection] = useState<CommSelection>({ kind: "supervisor" });
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [globalPrefsByProject, setGlobalPrefsByProject] = useState<
    Record<string, Record<string, CommMemberPrefs>>
  >({});
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addGlobalBotOpen, setAddGlobalBotOpen] = useState(false);
  const [createGlobalGroupOpen, setCreateGlobalGroupOpen] = useState(false);
  const [spawnAgentTarget, setSpawnAgentTarget] = useState<SpawnMemberAgentModalTarget | null>(null);
  const [localCreateGroupOpen, setLocalCreateGroupOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const qTrimmed = query.trim().toLowerCase();

  const defaultExpandProjectsCount = options.defaultExpandProjectsCount ?? 0;
  const globalProjectIds = useMemo(
    () => (isGlobal ? projects.map((p) => p.id).filter(Boolean) : []),
    [isGlobal, projects],
  );

  useEffect(() => {
    if (!isGlobal || defaultExpandProjectsCount <= 0 || autoExpandedProjectsRef.current) return;
    if (globalProjectIds.length === 0) return;
    autoExpandedProjectsRef.current = true;
    const toExpand = globalProjectIds.slice(0, defaultExpandProjectsCount);
    setExpandedProjectIds((prev) => {
      const next = { ...prev };
      for (const pid of toExpand) {
        if (next[pid] === undefined) next[pid] = true;
      }
      return next;
    });
  }, [defaultExpandProjectsCount, globalProjectIds, isGlobal]);
  const activeGlobalProjectIds = useMemo(() => {
    if (!isGlobal) return [];
    const set = new Set<string>();
    for (const [pid, expanded] of Object.entries(expandedProjectIds)) {
      if (expanded) set.add(pid);
    }
    if (
      commTarget.kind === "project_member" ||
      commTarget.kind === "project_group" ||
      commTarget.kind === "project_worker"
    ) {
      if (commTarget.projectId) set.add(commTarget.projectId);
    }
    if (qTrimmed) {
      for (const pid of globalProjectIds) set.add(pid);
    }
    return Array.from(set);
  }, [commTarget, expandedProjectIds, globalProjectIds, isGlobal, qTrimmed]);

  const includeMembersThreads =
    options.includeMembersThreadsFetch ??
    !(options.externalMembers !== undefined && options.externalThreads !== undefined);
  const includeJobs = options.includeJobsFetch ?? true;

  const scopedData = useScopedCommData(scope, {
    enabled: isGlobal || Boolean(projectId),
    includeMembersThreads,
    includeJobs,
    projectIds: isGlobal ? globalProjectIds : undefined,
    activeProjectIds: isGlobal ? activeGlobalProjectIds : undefined,
  });

  // Auto-expand the project that owns an active inline member/group/worker chat in global scope
  useEffect(() => {
    if (!isGlobal) return;
    if (
      commTarget.kind === "project_member" ||
      commTarget.kind === "project_group" ||
      commTarget.kind === "project_worker"
    ) {
      const pid = commTarget.projectId;
      if (!pid) return;
      setExpandedProjectIds((prev) => (prev[pid] ? prev : { ...prev, [pid]: true }));
    }
  }, [commTarget, isGlobal]);

  const members = options.externalMembers ?? scopedData.members;
  const threads = options.externalThreads ?? scopedData.threads;
  const jobs = scopedData.jobs;

  const enabledMembers = useMemo(
    () => members.filter((m) => m.enabled),
    [members],
  );

  const focusedWorkerJobId = studio?.focusedWorkerSessionJobId ?? null;
  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const currentUser = studio?.user ?? null;
  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};
  const telemetryMap = studio?.executionTelemetryByTicketId ?? {};
  const dagTasks = projectId ? studio?.dagByProject?.[projectId]?.tasks ?? [] : [];

  const selfHumanMember = useMemo(
    () =>
      enabledMembers.find(
        (m) =>
          !isBotMemberKind(m.kind) &&
          Boolean(
            (currentMemberId && m.memberId === currentMemberId) ||
              (currentUserId &&
                (m.userId === currentUserId || m.memberId === `user:${currentUserId}`)),
          ),
      ) ?? null,
    [currentMemberId, currentUserId, enabledMembers],
  );

  const effectiveSelfMemberId =
    selfHumanMember?.memberId ??
    currentMemberId ??
    (currentUserId ? `user:${currentUserId}` : null);

  const personalAgentJobs = useMemo(() => {
    if (isGlobal || !projectId || !effectiveSelfMemberId) return [];
    const list = scopedData.memberAgentsByMemberId[effectiveSelfMemberId] ?? [];
    return list.map((rec) => memberAgentRecordToWorkerJobLike(rec, projectId));
  }, [effectiveSelfMemberId, isGlobal, projectId, scopedData.memberAgentsByMemberId]);

  const botMemberAgentJobs = useMemo(() => {
    if (isGlobal || !projectId) return [];
    const selfId = effectiveSelfMemberId;
    const out: ReturnType<typeof memberAgentRecordToWorkerJobLike>[] = [];
    for (const [mid, list] of Object.entries(scopedData.memberAgentsByMemberId)) {
      if (!mid || mid === selfId || !Array.isArray(list) || list.length === 0) continue;
      for (const rec of list) {
        out.push(memberAgentRecordToWorkerJobLike(rec, projectId));
      }
    }
    return out;
  }, [effectiveSelfMemberId, isGlobal, projectId, scopedData.memberAgentsByMemberId]);

  useEffect(() => {
    if (!isGlobal) return;
    return subscribeMemberAgentsChanged(() => {
      setGlobalAgentsRev((n) => n + 1);
    });
  }, [isGlobal]);

  const globalDispatchSig = useMemo(() => {
    if (!isGlobal) return "";
    return globalProjectIds
      .map((pid) => `${pid}:${studio?.dispatchVersionByProject?.[pid] ?? 0}`)
      .join("|");
  }, [globalProjectIds, isGlobal, studio?.dispatchVersionByProject]);

  useEffect(() => {
    if (!isGlobal || !effectiveSelfMemberId || globalProjectIds.length === 0) return;
    let cancelled = false;
    for (const pid of globalProjectIds) {
      void listMemberAgents(pid, effectiveSelfMemberId)
        .then((res) => {
          if (cancelled) return;
          const nextList = Array.isArray(res?.agents) ? res.agents : [];
          setGlobalPersonalAgentsByProject((prev) => ({
            ...prev,
            [pid]: nextList,
          }));
        })
        .catch(() => {
          // Swallow transient or unmocked global listMemberAgents calls
        });
    }
    return () => {
      cancelled = true;
    };
  }, [effectiveSelfMemberId, globalAgentsRev, globalDispatchSig, globalProjectIds, isGlobal]);

  const jobsForSidebar = useMemo<ReadonlyArray<WorkerJobLike>>(() => {
    if (botMemberAgentJobs.length === 0) return jobs;
    const seen = new Set(jobs.map((j) => j.id));
    const merged: WorkerJobLike[] = [...jobs];
    for (const botJob of botMemberAgentJobs) {
      if (!seen.has(botJob.id)) {
        seen.add(botJob.id);
        merged.push(botJob);
      }
    }
    return merged;
  }, [botMemberAgentJobs, jobs]);

  const projectSelection: CommSelection = v3?.commSelection ?? localSelection;
  const setProjectSelection = useCallback(
    (next: CommSelection) => {
      if (v3) v3.setCommSelection(next);
      else setLocalSelection(next);
    },
    [v3],
  );

  const selection: UnifiedCommSelection = useMemo(() => {
    if (isGlobal) {
      return fromGlobalCommInlineTarget(commTarget);
    }
    return fromProjectCommSelection(projectId, projectSelection, focusedWorkerJobId);
  }, [commTarget, focusedWorkerJobId, isGlobal, projectId, projectSelection]);

  const inComm = useMemo(() => {
    if (isGlobal) return true;
    if (mode === "mobile") return true;
    return (
      studio?.activeTab === "chat" &&
      (studio?.projectViewMode === "comm" || studio?.projectViewMode === "chat") &&
      !focusedWorkerJobId
    );
  }, [focusedWorkerJobId, isGlobal, mode, studio?.activeTab, studio?.projectViewMode]);

  const commMemberPrefs = useMemo(() => {
    if (!isGlobal) {
      return v3?.commMemberPrefs ?? localPrefs;
    }
    return {};
  }, [isGlobal, localPrefs, v3?.commMemberPrefs]);

  const getGlobalMemberPrefs = useCallback(
    (pid: string, memberId: string): CommMemberPrefs => {
      const map = globalPrefsByProject[pid] ?? readCommPrefs(pid);
      return map[memberId] ?? {};
    },
    [globalPrefsByProject],
  );

  const updateCommMemberPref = useCallback(
    (
      memberId: string,
      patch: Partial<CommMemberPrefs>,
      targetProjectId?: string,
    ) => {
      const pid = targetProjectId ?? projectId;
      if (isGlobal || (targetProjectId && targetProjectId !== projectId)) {
        if (!pid) return;
        setGlobalPrefsByProject((prev) => {
          const existing = prev[pid] ?? readCommPrefs(pid);
          const nextMap: Record<string, CommMemberPrefs> = {
            ...existing,
            [memberId]: { ...(existing[memberId] ?? {}), ...patch },
          };
          writeCommPrefs(pid, nextMap);
          return { ...prev, [pid]: nextMap };
        });
        if (v3 && studio?.selectedProjectId === pid) {
          v3.updateCommMemberPref(memberId, patch);
        }
        return;
      }
      if (v3) {
        v3.updateCommMemberPref(memberId, patch);
      } else {
        setLocalPrefs((prev) => {
          const nextMap: Record<string, CommMemberPrefs> = {
            ...prev,
            [memberId]: { ...(prev[memberId] ?? {}), ...patch },
          };
          if (pid) writeCommPrefs(pid, nextMap);
          return nextMap;
        });
      }
    },
    [isGlobal, projectId, studio?.selectedProjectId, v3],
  );

  const sidebarModel = useMemo(
    () =>
      isGlobal
        ? buildChatSidebarModel({
            members: [],
            threads: [],
            jobs: [],
            dagTasks: [],
            liveActivityByJobId: {},
            query: "",
            filter: "all",
            activeOnly: false,
            sortMode: "recent",
            memberPrefs: {},
            currentMemberId,
            currentUserId,
            currentUser,
          })
        : buildChatSidebarModel({
            members,
            threads,
            jobs: jobsForSidebar,
            personalAgentJobs,
            dagTasks,
            supervisorDispatchState: scopedData.dispatchState?.thread ?? null,
            liveActivityByJobId: liveActivityMap,
            telemetryByJobId: telemetryMap,
            activeBotTurnsByThreadId: studio?.activeBotTurnsByThreadId,
            latestTurnOutcomeByThreadId: studio?.latestTurnOutcomeByThreadId,
            query,
            filter: mode === "mobile" ? "all" : filter,
            activeOnly: mode === "mobile" ? false : activeOnly,
            sortMode: mode === "mobile" ? "recent" : sortMode,
            memberPrefs: commMemberPrefs,
            currentMemberId,
            currentUserId,
            currentUser,
          }),
    [
      activeOnly,
      commMemberPrefs,
      currentMemberId,
      currentUser,
      currentUserId,
      dagTasks,
      filter,
      isGlobal,
      jobs,
      jobsForSidebar,
      liveActivityMap,
      telemetryMap,
      members,
      mode,
      personalAgentJobs,
      query,
      scopedData.dispatchState?.thread,
      sortMode,
      studio?.activeBotTurnsByThreadId,
      studio?.latestTurnOutcomeByThreadId,
      threads,
    ],
  );

  useEffect(() => {
    if (!isGlobal && filter === "groups" && sidebarModel.totalGroupCount === 0) {
      setFilter("all");
    }
  }, [filter, isGlobal, sidebarModel.totalGroupCount]);

  const effectiveDirector =
    options.externalDirectorMember ?? sidebarModel.directorMember;

  const projectNeedsYouCount = useMemo(() => {
    if (!projectId) return 0;
    return filterProjectNeedsYouItems(v3?.needsYouItems ?? [], projectId).length;
  }, [projectId, v3?.needsYouItems]);

  const ensureGlobalChatTab = useCallback(() => {
    setAllProjectsCommSubView("global_chat");
    if (studio && studio.activeTab !== "global_chat") {
      studio.setActiveTab("global_chat", { navigationMode: "peer" });
    }
  }, [studio]);

  const openGlobalChat = useCallback(() => {
    setGlobalCommTarget({ kind: "global_chat" });
    setAllProjectsCommSubView("global_chat");
    studio?.setActiveTab("global_chat", { navigationMode: "peer" });
    options.onSelectInlineItem?.();
  }, [options.onSelectInlineItem, studio]);

  const openGlobalMember = useCallback(
    (memberId: string, threadId?: string) => {
      setGlobalCommTarget({
        kind: "global_member",
        memberId,
        ...(threadId ? { threadId } : {}),
      });
      ensureGlobalChatTab();
      options.onSelectInlineItem?.();
      options.onSelectionNavigate?.({
        kind: "member",
        scope: { kind: "global" },
        memberId,
        ...(threadId ? { threadId } : {}),
      });
    },
    [ensureGlobalChatTab, options.onSelectInlineItem, options.onSelectionNavigate],
  );

  const openGlobalGroup = useCallback(
    (threadId: string) => {
      setGlobalCommTarget({ kind: "global_group", threadId });
      ensureGlobalChatTab();
      options.onSelectInlineItem?.();
      options.onSelectionNavigate?.({
        kind: "group",
        scope: { kind: "global" },
        threadId,
      });
    },
    [ensureGlobalChatTab, options.onSelectInlineItem, options.onSelectionNavigate],
  );

  const handleGlobalGroupCreated = useCallback(
    (created: OrgThreadV3) => {
      upsertScopedCommThread({ kind: "global" }, created);
      openGlobalGroup(created.id);
    },
    [openGlobalGroup],
  );

  const handleGlobalBotCreated = useCallback(
    (member: ProjectOrgMember) => {
      studio?.bumpOrgMembersVersion?.(STUDIO_GLOBAL_SCOPE_ID);
      void scopedData.refresh();
      openGlobalMember(member.memberId);
    },
    [openGlobalMember, scopedData, studio],
  );

  const openSupervisor = useCallback(
    (targetProjectId?: string) => {
      const pid = targetProjectId ?? projectId;
      if (isGlobal || (targetProjectId && targetProjectId !== projectId)) {
        if (!pid) return;
        setGlobalCommTarget({ kind: "project_supervisor", projectId: pid });
        ensureGlobalChatTab();
        options.onSelectInlineItem?.();
        options.onSelectionNavigate?.({
          kind: "supervisor",
          scope: { kind: "project", projectId: pid },
        });
        return;
      }
      if (!pid) return;
      if (mode === "mobile") {
        setProjectSelection({ kind: "supervisor" });
      } else if (v3) {
        v3.enterProjectComm(pid, {
          navigationMode: "peer",
          selection: { kind: "supervisor" },
        });
      } else {
        studio?.openProjectView(pid, "comm", { navigationMode: "peer" });
      }
      options.onSelectionNavigate?.({
        kind: "supervisor",
        scope: { kind: "project", projectId: pid },
      });
    },
    [
      ensureGlobalChatTab,
      isGlobal,
      mode,
      options.onSelectInlineItem,
      options.onSelectionNavigate,
      projectId,
      setProjectSelection,
      studio,
      v3,
    ],
  );

  const openGroup = useCallback(
    (threadId: string, targetProjectId?: string) => {
      const pid = targetProjectId ?? projectId;
      if (isGlobal || (targetProjectId && targetProjectId !== projectId)) {
        if (!pid) return;
        setGlobalCommTarget({ kind: "project_group", projectId: pid, threadId });
        ensureGlobalChatTab();
        options.onSelectInlineItem?.();
        options.onSelectionNavigate?.({
          kind: "group",
          scope: { kind: "project", projectId: pid },
          threadId,
        });
        return;
      }
      if (!pid) return;
      if (mode === "mobile") {
        setProjectSelection({ kind: "group", threadId });
      } else if (v3) {
        v3.enterProjectComm(pid, {
          navigationMode: "peer",
          selection: { kind: "group", threadId },
        });
      } else {
        studio?.openProjectView(pid, "comm", { navigationMode: "peer" });
      }
      options.onSelectionNavigate?.({
        kind: "group",
        scope: { kind: "project", projectId: pid },
        threadId,
      });
    },
    [
      ensureGlobalChatTab,
      isGlobal,
      mode,
      options.onSelectInlineItem,
      options.onSelectionNavigate,
      projectId,
      setProjectSelection,
      studio,
      v3,
    ],
  );

  const openMember = useCallback(
    (memberId: string, threadId?: string, targetProjectId?: string) => {
      const pid = targetProjectId ?? projectId;
      if (isGlobal || (targetProjectId && targetProjectId !== projectId)) {
        if (!pid) return;
        setGlobalCommTarget({
          kind: "project_member",
          projectId: pid,
          memberId,
          ...(threadId ? { threadId } : {}),
        });
        ensureGlobalChatTab();
        options.onSelectInlineItem?.();
        options.onSelectionNavigate?.({
          kind: "member",
          scope: { kind: "project", projectId: pid },
          memberId,
          ...(threadId ? { threadId } : {}),
        });
        return;
      }
      if (!pid) return;
      if (mode === "mobile") {
        setProjectSelection({ kind: "member", memberId, ...(threadId ? { threadId } : {}) });
      } else if (v3) {
        v3.enterProjectComm(pid, {
          navigationMode: "peer",
          selection: { kind: "member", memberId, ...(threadId ? { threadId } : {}) },
        });
      } else {
        studio?.openProjectView(pid, "comm", { navigationMode: "peer" });
      }
      options.onSelectionNavigate?.({
        kind: "member",
        scope: { kind: "project", projectId: pid },
        memberId,
        ...(threadId ? { threadId } : {}),
      });
    },
    [
      ensureGlobalChatTab,
      isGlobal,
      mode,
      options.onSelectInlineItem,
      options.onSelectionNavigate,
      projectId,
      setProjectSelection,
      studio,
      v3,
    ],
  );

  const openWorker = useCallback(
    (workerId: string, targetProjectId?: string) => {
      const pid = targetProjectId ?? projectId;
      if (isGlobal || (targetProjectId && targetProjectId !== projectId)) {
        if (!pid) return;
        setGlobalCommTarget({ kind: "project_worker", projectId: pid, jobId: workerId });
        ensureGlobalChatTab();
        options.onSelectInlineItem?.();
        options.onSelectionNavigate?.({
          kind: "worker",
          scope: { kind: "project", projectId: pid },
          jobId: workerId,
        });
        return;
      }
      if (!pid) return;
      studio?.openWorkerLiveSession?.(workerId, {
        projectId: pid,
        returnView: "comm",
        replace: Boolean(focusedWorkerJobId),
        target: "center",
      });
    },
    [
      ensureGlobalChatTab,
      focusedWorkerJobId,
      isGlobal,
      options.onSelectInlineItem,
      options.onSelectionNavigate,
      projectId,
      studio,
    ],
  );

  const handleOpenMemberProfile = useCallback(
    (
      member: ProjectOrgMember,
      initialTab: "profile" | "memory" | "config",
      targetProjectId?: string,
    ) => {
      const pid = targetProjectId ?? projectId;
      if (!pid) return;
      rightDock?.openRightDockPane({
        kind: "member_profile",
        title: `${member.displayName} · 档案与设置`,
        payload: { projectId: pid, memberId: member.memberId, initialTab },
      });
    },
    [projectId, rightDock],
  );

  const handleCreateMemberSession = useCallback(
    async (member: ProjectOrgMember, targetProjectId?: string) => {
      const pid = targetProjectId ?? projectId;
      if (!pid) return;
      try {
        const created = await createMemberSession(
          pid,
          member.memberId,
          `与${member.displayName}的新会话`,
          currentMemberId,
        );
        upsertScopedCommThread({ kind: "project", projectId: pid }, created);
        if (!isGlobal && pid === projectId) {
          options.onThreadsMutated?.((prev) => [
            created,
            ...prev.filter((t) => t.id !== created.id),
          ]);
        }
        updateCommMemberPref(member.memberId, { expanded: true }, pid);
        openMember(member.memberId, created.id, pid);
        notifyCommThreadsChanged(pid);
      } catch {
        openMember(member.memberId, undefined, pid);
      }
    },
    [
      currentMemberId,
      isGlobal,
      openMember,
      options.onThreadsMutated,
      projectId,
      updateCommMemberPref,
    ],
  );

  const expandMoreChildren = useCallback((key: string) => {
    setExtraHistoryByKey((prev) => ({
      ...prev,
      [key]: (prev[key] ?? 0) + CHILD_SESSION_PAGE_STEP,
    }));
  }, []);

  const expandMoreThreads = useCallback((key: string) => {
    setExtraThreadHistoryByKey((prev) => ({
      ...prev,
      [key]: (prev[key] ?? 0) + CHILD_SESSION_PAGE_STEP,
    }));
  }, []);

  const expandMorePersonalWorkers = useCallback((key: string) => {
    setExtraPersonalHistoryByKey((prev) => ({
      ...prev,
      [key]: (prev[key] ?? 0) + CHILD_SESSION_PAGE_STEP,
    }));
  }, []);

  const openSpawnAgentModal = useCallback((target: SpawnMemberAgentModalTarget) => {
    setSpawnAgentTarget(target);
  }, []);

  const closeSpawnAgentModal = useCallback(() => {
    setSpawnAgentTarget(null);
  }, []);

  const handleMemberAgentsSpawned = useCallback(
    async (
      result: SpawnMemberAgentsResponse,
      opts?: { openFirstAgent?: boolean; projectId?: string },
    ) => {
      const targetPid = opts?.projectId ?? spawnAgentTarget?.projectId ?? projectId;
      const targetMid = spawnAgentTarget?.memberId ?? result.memberId;
      if (targetPid && targetMid) {
        updateCommMemberPref(targetMid, { expanded: true }, targetPid);
        await scopedData.refreshMemberAgents(targetPid, targetMid);
        if (isGlobal) {
          try {
            const refreshed = await listMemberAgents(targetPid, targetMid);
            setGlobalPersonalAgentsByProject((prev) => ({
              ...prev,
              [targetPid]: Array.isArray(refreshed?.agents) ? refreshed.agents : [],
            }));
          } catch {
            // Best-effort immediate refresh for global 「我的会话」
          }
        }
        studio?.bumpProjectDispatchVersion?.(targetPid);
      }
      setSpawnAgentTarget(null);
      const firstTicketId = result.tickets?.[0]?.ticketId ?? result.ticketId;
      if (opts?.openFirstAgent && firstTicketId && targetPid) {
        openWorker(firstTicketId, targetPid);
      }
    },
    [isGlobal, openWorker, projectId, scopedData, spawnAgentTarget, studio, updateCommMemberPref],
  );

  const handleCreateGroupClick = useCallback(() => {
    if (options.onOpenCreateGroup) {
      options.onOpenCreateGroup();
    } else {
      setLocalCreateGroupOpen(true);
    }
  }, [options.onOpenCreateGroup]);

  const handleGroupCreated = useCallback(
    (created: OrgThreadV3) => {
      if (projectId) {
        upsertScopedCommThread({ kind: "project", projectId }, created);
        options.onThreadsMutated?.((prev) => [
          created,
          ...prev.filter((t) => t.id !== created.id),
        ]);
        openGroup(created.id, projectId);
      }
    },
    [openGroup, options.onThreadsMutated, projectId],
  );

  const handleMemberAdded = useCallback(() => {
    if (projectId) {
      studio?.bumpOrgMembersVersion?.(projectId);
      void scopedData.refresh(projectId);
    }
    options.onReload?.();
  }, [options.onReload, projectId, scopedData, studio]);

  const confirmRemoveMember = useCallback(async () => {
    if (!projectId || !removeTarget) return;
    await api.removeProjectOrgMember(projectId, removeTarget.memberId);
    studio?.bumpOrgMembersVersion?.(projectId);
    if (
      projectSelection.kind === "member" &&
      projectSelection.memberId === removeTarget.memberId
    ) {
      setProjectSelection({ kind: "supervisor" });
      if (mode !== "mobile") {
        openSupervisor(projectId);
      }
    }
    setRemoveTarget(null);
    await scopedData.refresh(projectId);
    options.onReload?.();
  }, [
    mode,
    openSupervisor,
    options.onReload,
    projectId,
    projectSelection,
    removeTarget,
    scopedData,
    setProjectSelection,
    studio,
  ]);

  const filterLabel =
    filter === "all"
      ? "全部会话"
      : filter === "groups"
        ? "群聊"
        : filter === "bots"
          ? "机器人与成员"
          : "含子 Worker";

  const toggleSortMode = useCallback(() => {
    setSortMode((prev) => (prev === "recent" ? "name" : "recent"));
  }, []);

  const effectiveHumanPrefs = useMemo(
    () =>
      computeEffectiveHumanPrefs(
        sidebarModel.humanMembers,
        sidebarModel.threadsByMemberId,
        commMemberPrefs,
        query,
      ),
    [commMemberPrefs, query, sidebarModel.humanMembers, sidebarModel.threadsByMemberId],
  );

  const botItems = useMemo<CommBotTreeItemVM[]>(() => {
    if (isGlobal) return [];
    return sidebarModel.botNodes.map((node) => {
      const isSupervisorMemberSelected =
        node.isSupervisor &&
        inComm &&
        projectSelection.kind === "member" &&
        projectSelection.memberId === node.botKey;
      const isMainChatActive = node.isSupervisor
        ? inComm && (projectSelection.kind === "supervisor" || isSupervisorMemberSelected)
        : inComm &&
          projectSelection.kind === "member" &&
          projectSelection.memberId === node.botKey;
      const matchedSelectedThreadId =
        isMainChatActive &&
        projectSelection.kind === "member" &&
        projectSelection.threadId &&
        node.sessions.some((s) => s.id === projectSelection.threadId)
          ? projectSelection.threadId
          : undefined;
      const hasActiveChildWorker =
        Boolean(focusedWorkerJobId) &&
        node.workers.some((w) => w.id === focusedWorkerJobId);
      const prefs = commMemberPrefs[node.botKey] ?? {};
      const isExpanded = resolveBotNodeExpanded({
        explicitExpanded: prefs.expanded,
        isActiveBot: isMainChatActive || hasActiveChildWorker,
        hasRunningWorker: node.runningWorkerCount > 0,
        forceExpandForSearch: node.forceExpandForSearch,
        filterWorkersOnly: mode !== "mobile" && filter === "workers",
        hasExpandableChildren: node.hasExpandableChildren,
      });
      const canExpand = node.hasExpandableChildren || isExpanded;
      const isBotRowHighlighted =
        isMainChatActive && !matchedSelectedThreadId && !hasActiveChildWorker && !isExpanded;
      const childKey = `${projectId}:${node.botKey}`;
      const activeChildId = hasActiveChildWorker
        ? focusedWorkerJobId
        : matchedSelectedThreadId ?? null;
      const { slice: childSlice } = buildBotChildSessionSlice(
        node.sessions,
        node.workers,
        extraHistoryByKey[childKey] ?? 0,
        activeChildId,
      );
      const { threadSlice, workerSlice } = buildBotChildSectionSlices(
        node.sessions,
        node.workers,
        {
          extraThreadHistory: extraThreadHistoryByKey[childKey] ?? 0,
          extraWorkerHistory: extraHistoryByKey[childKey] ?? 0,
          activeThreadId: matchedSelectedThreadId ?? null,
          activeWorkerId: hasActiveChildWorker ? focusedWorkerJobId : null,
        },
      );

      return {
        projectId,
        node,
        member: node.member,
        isBot: true,
        isSupervisor: node.isSupervisor,
        prefs,
        isExpanded,
        canExpand,
        isMainChatActive,
        isBotRowHighlighted,
        selectedThreadId: matchedSelectedThreadId,
        activeWorkerId: hasActiveChildWorker ? (focusedWorkerJobId ?? undefined) : undefined,
        timeText: formatRelativeCommTime(node.latestActivityAt),
        showPendingDot: node.isSupervisor && projectNeedsYouCount > 0,
        showUnreadDot: !node.muted && node.unreadCount > 0,
        childSlice,
        threadSlice,
        workerSlice,
        onSelectMain: () => {
          if (node.isSupervisor) {
            openSupervisor(projectId);
          } else {
            openMember(node.botKey, undefined, projectId);
          }
        },
        onSelectSession: (threadId) => openMember(node.botKey, threadId, projectId),
        onSelectWorker: (workerId) => openWorker(workerId, projectId),
        onToggleExpand: () =>
          updateCommMemberPref(node.botKey, { expanded: !isExpanded }, projectId),
        onExpandMoreChildren: () => expandMoreChildren(childKey),
        onExpandMoreThreads: () => expandMoreThreads(childKey),
        onOpenProfile: (tab) => {
          if (node.member) handleOpenMemberProfile(node.member, tab, projectId);
        },
        onNewSession: () => {
          if (node.member) void handleCreateMemberSession(node.member, projectId);
        },
        onTogglePin: () =>
          updateCommMemberPref(node.botKey, { pinned: !prefs.pinned }, projectId),
        onToggleMute: () =>
          updateCommMemberPref(node.botKey, { muted: !prefs.muted }, projectId),
        onRequestRemove:
          node.member && node.member.orgRole !== "director"
            ? () => setRemoveTarget(node.member!)
            : undefined,
      };
    });
  }, [
    commMemberPrefs,
    expandMoreChildren,
    expandMoreThreads,
    extraHistoryByKey,
    extraThreadHistoryByKey,
    filter,
    focusedWorkerJobId,
    handleCreateMemberSession,
    handleOpenMemberProfile,
    inComm,
    isGlobal,
    mode,
    openMember,
    openSupervisor,
    openWorker,
    projectId,
    projectNeedsYouCount,
    projectSelection,
    sidebarModel.botNodes,
    updateCommMemberPref,
  ]);

  const myAgentsItem = useMemo<CommPersonalAgentsItemVM | null>(() => {
    if (isGlobal || !projectId || !sidebarModel.myAgentsNode) return null;
    const node = sidebarModel.myAgentsNode;
    const prefs = commMemberPrefs[node.memberId] ?? {};
    const hasActiveChildWorker =
      Boolean(focusedWorkerJobId) &&
      node.workers.some((w) => w.id === focusedWorkerJobId);
    const isExpanded = resolveBotNodeExpanded({
      explicitExpanded: prefs.expanded,
      isActiveBot: hasActiveChildWorker,
      hasRunningWorker: node.runningWorkerCount > 0,
      forceExpandForSearch: node.forceExpandForSearch,
      filterWorkersOnly: mode !== "mobile" && filter === "workers",
      hasExpandableChildren: node.hasExpandableChildren,
    });
    const childKey = `${projectId}:${node.memberId}`;
    const workerEntries = node.workers.map((worker) => ({
      kind: "worker" as const,
      id: worker.id,
      isActive: worker.isRunning,
      timestamp: worker.activityTimestamp ?? 0,
      worker,
    }));
    const workerSlice = sliceVisibleChildSessions(
      workerEntries,
      extraPersonalHistoryByKey[childKey] ?? 0,
      hasActiveChildWorker ? focusedWorkerJobId : null,
    );
    const projName = studio?.projects?.find((p) => p.id === projectId)?.name;

    return {
      projectId,
      node,
      prefs,
      isExpanded,
      canExpand: node.hasExpandableChildren || isExpanded,
      hasActiveChildWorker,
      activeWorkerId: hasActiveChildWorker ? (focusedWorkerJobId ?? undefined) : undefined,
      timeText: formatRelativeCommTime(node.latestActivityAt),
      workerSlice,
      onToggleExpand: () =>
        updateCommMemberPref(node.memberId, { expanded: !isExpanded }, projectId),
      onSelectWorker: (workerId) => openWorker(workerId, projectId),
      onExpandMoreWorkers: () => expandMorePersonalWorkers(childKey),
      onOpenSpawnModal: () =>
        openSpawnAgentModal({
          projectId,
          projectName: projName,
          memberId: node.memberId,
          memberDisplayName: node.displayName,
          memberRoleTitle: node.roleTitle,
        }),
    };
  }, [
    commMemberPrefs,
    expandMorePersonalWorkers,
    extraPersonalHistoryByKey,
    filter,
    focusedWorkerJobId,
    isGlobal,
    mode,
    openSpawnAgentModal,
    openWorker,
    projectId,
    sidebarModel.myAgentsNode,
    studio?.projects,
    updateCommMemberPref,
  ]);

  const groupItems = useMemo<CommGroupItemVM[]>(() => {
    if (isGlobal) return [];
    return sidebarModel.groups.map((group) => ({
      group,
      isActive:
        inComm &&
        projectSelection.kind === "group" &&
        projectSelection.threadId === group.id,
      timeText: formatRelativeCommTime(group.updatedAt),
      hasUnread: (group.unreadCount ?? 0) > 0,
      onSelect: () => openGroup(group.id, projectId),
    }));
  }, [inComm, isGlobal, openGroup, projectId, projectSelection, sidebarModel.groups]);

  const projectGroups = useMemo<GlobalCommProjectTreeVM[]>(() => {
    if (!isGlobal) return [];
    const results: GlobalCommProjectTreeVM[] = [];
    for (const proj of projects) {
        const slice = scopedData.projectSlices[proj.id];
        const pMembers = (slice?.members ?? []).filter((m) => m.enabled);
        const pThreads = slice?.threads ?? [];
        const pJobs = slice?.jobs ?? [];
        const pSelfHuman =
          pMembers.find(
            (m) =>
              !isBotMemberKind(m.kind) &&
              Boolean(
                (currentMemberId && m.memberId === currentMemberId) ||
                  (currentUserId &&
                    (m.userId === currentUserId || m.memberId === `user:${currentUserId}`)),
              ),
          ) ?? null;
        const pSelfMemberId = pSelfHuman?.memberId ?? effectiveSelfMemberId;
        const sliceAgents = pSelfMemberId
          ? slice?.memberAgentsByMemberId?.[pSelfMemberId] ?? []
          : [];
        const fetchedAgents = globalPersonalAgentsByProject[proj.id] ?? [];
        const mergedAgentRecords: MemberAgentRecord[] = [];
        const seenAgentIds = new Set<string>();
        for (const rec of [...sliceAgents, ...fetchedAgents]) {
          if (!rec.ticketId || seenAgentIds.has(rec.ticketId)) continue;
          seenAgentIds.add(rec.ticketId);
          mergedAgentRecords.push(rec);
        }
        const pPersonalAgentJobs = mergedAgentRecords.map((rec) =>
          memberAgentRecordToWorkerJobLike(rec, proj.id),
        );
        const pDagTasks = studio?.dagByProject?.[proj.id]?.tasks ?? [];
        const model = buildChatSidebarModel({
          members: pMembers,
          threads: pThreads,
          jobs: pJobs,
          personalAgentJobs: pPersonalAgentJobs,
          dagTasks: pDagTasks,
          supervisorDispatchState: slice?.dispatchState?.thread ?? null,
          liveActivityByJobId: liveActivityMap,
          telemetryByJobId: telemetryMap,
          activeBotTurnsByThreadId: studio?.activeBotTurnsByThreadId,
          latestTurnOutcomeByThreadId: studio?.latestTurnOutcomeByThreadId,
          query: "",
          filter: "all",
          activeOnly: false,
          sortMode: "recent",
          memberPrefs: {},
          currentMemberId,
          currentUserId,
          currentUser,
        });
        const activeGroups = model.groups;

        const baseMemberNodes: ChatBotTreeNode[] = model.botNodes.filter((n) => Boolean(n.member));
        const existingIds = new Set(baseMemberNodes.map((n) => n.member!.memberId));
        for (const h of model.humanMembers) {
          if (existingIds.has(h.memberId)) continue;
          baseMemberNodes.push({
            botKey: h.memberId,
            isSupervisor: false,
            displayName: h.displayName,
            member: h,
            homeThread: null,
            sessions: model.threadsByMemberId[h.memberId] ?? [],
            workers: [],
            runningWorkerCount: 0,
            preparingWorkerCount: 0,
            queuedWorkerCount: 0,
            waitingAuthCount: 0,
            waitingApprovalCount: 0,
            retryingWorkerCount: 0,
            workerBuckets: EMPTY_EXECUTION_BUCKETS,
            hasRunningActivity: false,
            unreadCount: 0,
            latestActivityAt: 0,
            latestSummary: "",
            pinned: false,
            muted: false,
            forceExpandForSearch: false,
            hasExpandableChildren: (model.threadsByMemberId[h.memberId] ?? []).length > 0,
          });
        }

        const projectMatchesQuery =
          !qTrimmed ||
          `${proj.name} ${proj.slug} ${proj.engineType}`.toLowerCase().includes(qTrimmed);
        const matchedNodes = qTrimmed
          ? baseMemberNodes.filter(
              (n) =>
                `${n.displayName} ${n.member?.title ?? ""} ${n.latestSummary}`
                  .toLowerCase()
                  .includes(qTrimmed) ||
                n.workers.some((w) =>
                  `${w.title} ${w.liveSummary}`.toLowerCase().includes(qTrimmed),
                ),
            )
          : baseMemberNodes;
        const matchedGroups = qTrimmed
          ? activeGroups.filter((g) => (g.title || "群聊").toLowerCase().includes(qTrimmed))
          : activeGroups;
        const myAgentsMatchesQuery = Boolean(
          qTrimmed &&
            model.myAgentsNode &&
            ("我的会话 我发起的会话".toLowerCase().includes(qTrimmed) ||
              model.myAgentsNode.workers.some((w) =>
                `${w.title} ${w.roleLabel} ${w.liveSummary}`.toLowerCase().includes(qTrimmed),
              )),
        );
        const hasChildMatch =
          Boolean(qTrimmed) &&
          (matchedNodes.length > 0 || matchedGroups.length > 0 || myAgentsMatchesQuery);
        if (qTrimmed && !projectMatchesQuery && !hasChildMatch) continue;

        const visibleNodes = projectMatchesQuery ? baseMemberNodes : matchedNodes;
        const visibleGroups = projectMatchesQuery ? activeGroups : matchedGroups;
        const isExpanded = Boolean(expandedProjectIds[proj.id]) || hasChildMatch;
        const isProjectSupervisorActive =
          commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id;
        const attn = v3?.projectAttentionById?.[proj.id];
        const isRunning =
          model.totalRunningWorkers > 0 ||
          visibleNodes.some((n) => n.hasRunningActivity) ||
          Boolean(model.myAgentsNode?.hasRunningActivity) ||
          (Boolean(attn?.isRunning) && model.totalWorkers === 0);

        const memberItems: CommBotTreeItemVM[] = visibleNodes.map((node) => {
          const member = node.member!;
          const isBot = node.isSupervisor ? true : isBotMemberKind(member.kind);
          const isActive = node.isSupervisor
            ? (commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id) ||
              (commTarget.kind === "project_member" &&
                commTarget.projectId === proj.id &&
                commTarget.memberId === member.memberId)
            : commTarget.kind === "project_member" &&
              commTarget.projectId === proj.id &&
              commTarget.memberId === member.memberId;
          const activeThreadId =
            commTarget.kind === "project_member" &&
            commTarget.projectId === proj.id &&
            commTarget.memberId === member.memberId
              ? commTarget.threadId
              : undefined;
          const activeWorkerId =
            commTarget.kind === "project_worker" &&
            commTarget.projectId === proj.id &&
            node.workers.some((w) => w.id === commTarget.jobId)
              ? commTarget.jobId
              : undefined;
          const childKey = `${proj.id}:${member.memberId}`;
          const prefs = getGlobalMemberPrefs(proj.id, member.memberId);
          const activeChildId = activeWorkerId ?? activeThreadId ?? null;
          const { slice: childSlice } = buildBotChildSessionSlice(
            node.sessions,
            node.workers,
            extraHistoryByKey[childKey] ?? 0,
            activeChildId,
          );
          const { threadSlice, workerSlice } = buildBotChildSectionSlices(
            node.sessions,
            node.workers,
            {
              extraThreadHistory: extraThreadHistoryByKey[childKey] ?? 0,
              extraWorkerHistory: extraHistoryByKey[childKey] ?? 0,
              activeThreadId: activeThreadId ?? null,
              activeWorkerId: activeWorkerId ?? null,
            },
          );
          const isNodeExpanded =
            typeof prefs.expanded === "boolean"
              ? prefs.expanded
              : childSlice.visible.length > 0;

          return {
            projectId: proj.id,
            node,
            member,
            isBot,
            isSupervisor: node.isSupervisor,
            prefs,
            isExpanded: isNodeExpanded,
            canExpand: node.hasExpandableChildren,
            isMainChatActive: isActive,
            isBotRowHighlighted: isActive && !activeThreadId && !activeWorkerId,
            selectedThreadId: activeThreadId,
            activeWorkerId,
            timeText: formatRelativeCommTime(node.latestActivityAt),
            showPendingDot: false,
            showUnreadDot: !prefs.muted && node.unreadCount > 0,
            childSlice,
            threadSlice,
            workerSlice,
            onSelectMain: () =>
              node.isSupervisor
                ? openSupervisor(proj.id)
                : openMember(member.memberId, undefined, proj.id),
            onSelectSession: (threadId) =>
              openMember(member.memberId, threadId, proj.id),
            onSelectWorker: (jobId) => openWorker(jobId, proj.id),
            onToggleExpand: () =>
              updateCommMemberPref(
                member.memberId,
                { expanded: !isNodeExpanded },
                proj.id,
              ),
            onExpandMoreChildren: () => expandMoreChildren(childKey),
            onExpandMoreThreads: () => expandMoreThreads(childKey),
            onOpenProfile: () => handleOpenMemberProfile(member, "profile", proj.id),
            onNewSession: () => void handleCreateMemberSession(member, proj.id),
            onTogglePin: () =>
              updateCommMemberPref(member.memberId, { pinned: !prefs.pinned }, proj.id),
            onToggleMute: () =>
              updateCommMemberPref(member.memberId, { muted: !prefs.muted }, proj.id),
          };
        });

        let myAgentsItemForProj: CommPersonalAgentsItemVM | null = null;
        if (model.myAgentsNode && (projectMatchesQuery || myAgentsMatchesQuery)) {
          const pNode = model.myAgentsNode;
          const pPrefs = getGlobalMemberPrefs(proj.id, pNode.memberId);
          const pChildKey = `${proj.id}:${pNode.memberId}`;
          const activePersonalWorkerId =
            commTarget.kind === "project_worker" &&
            commTarget.projectId === proj.id &&
            pNode.workers.some((w) => w.id === commTarget.jobId)
              ? commTarget.jobId
              : undefined;
          const workerEntries = pNode.workers.map((worker) => ({
            kind: "worker" as const,
            id: worker.id,
            isActive: worker.isRunning,
            timestamp: worker.activityTimestamp ?? 0,
            worker,
          }));
          const workerSlice = sliceVisibleChildSessions(
            workerEntries,
            extraPersonalHistoryByKey[pChildKey] ?? 0,
            activePersonalWorkerId ?? null,
          );
          const isPersonalExpanded =
            typeof pPrefs.expanded === "boolean"
              ? pPrefs.expanded
              : Boolean(activePersonalWorkerId) || myAgentsMatchesQuery || pNode.workers.length > 0;
          myAgentsItemForProj = {
            projectId: proj.id,
            node: pNode,
            prefs: pPrefs,
            isExpanded: isPersonalExpanded,
            canExpand: pNode.hasExpandableChildren || isPersonalExpanded,
            hasActiveChildWorker: Boolean(activePersonalWorkerId),
            activeWorkerId: activePersonalWorkerId,
            timeText: formatRelativeCommTime(pNode.latestActivityAt),
            workerSlice,
            onToggleExpand: () =>
              updateCommMemberPref(
                pNode.memberId,
                { expanded: !isPersonalExpanded },
                proj.id,
              ),
            onSelectWorker: (jobId) => openWorker(jobId, proj.id),
            onExpandMoreWorkers: () => expandMorePersonalWorkers(pChildKey),
            onOpenSpawnModal: () =>
              openSpawnAgentModal({
                projectId: proj.id,
                projectName: proj.name,
                memberId: pNode.memberId,
                memberDisplayName: pNode.displayName,
                memberRoleTitle: pNode.roleTitle,
              }),
          };
        }

        results.push({
          project: proj,
          slice,
          isExpanded,
          isProjectSupervisorActive,
          isRunning,
          engineLabel: getProjectEngineLabel(proj.engineType),
          memberItems,
          myAgentsItem: myAgentsItemForProj,
          groups: visibleGroups,
          totalRunningWorkers: model.totalRunningWorkers,
          workerBuckets: model.totalBuckets,
          hasChildMatch,
          onSelectProjectSupervisor: () => openSupervisor(proj.id),
          onToggleProjectExpand: () => {
            const nextExpanded = !expandedProjectIds[proj.id];
            setExpandedProjectIds((prev) => ({ ...prev, [proj.id]: nextExpanded }));
            if (nextExpanded && !slice?.loadedMembersThreads && !slice?.loadingMembersThreads) {
              void scopedData.ensureProjectLoaded(proj.id);
            }
          },
          onOpenGroup: (threadId: string) => openGroup(threadId, proj.id),
        });
    }
    return results;
  }, [
    commTarget,
    currentMemberId,
    currentUser,
    currentUserId,
    effectiveSelfMemberId,
    expandMoreChildren,
    expandMorePersonalWorkers,
    expandMoreThreads,
    expandedProjectIds,
    extraHistoryByKey,
    extraPersonalHistoryByKey,
    extraThreadHistoryByKey,
    getGlobalMemberPrefs,
    globalPersonalAgentsByProject,
    handleCreateMemberSession,
    handleOpenMemberProfile,
    isGlobal,
    liveActivityMap,
    telemetryMap,
    openGroup,
    openMember,
    openSpawnAgentModal,
    openSupervisor,
    openWorker,
    projects,
    qTrimmed,
    scopedData,
    studio?.activeBotTurnsByThreadId,
    studio?.dagByProject,
    studio?.latestTurnOutcomeByThreadId,
    updateCommMemberPref,
    v3?.projectAttentionById,
  ]);

  const globalBotItems = useMemo<GlobalBotItemVM[]>(() => {
    if (!isGlobal) return [];
    const bots = enabledMembers.filter((m) => isBotMemberKind(m.kind));
    const filtered = qTrimmed
      ? bots.filter((m) =>
          `${m.displayName} ${m.title ?? ""} ${m.slug ?? ""}`
            .toLowerCase()
            .includes(qTrimmed),
        )
      : bots;
    return filtered.map((member) => {
      const relatedThreads = threads.filter(
        (t) =>
          (t.kind === "home" || t.kind === "dm") &&
          (t.ownerMemberId === member.memberId || t.participants.includes(member.memberId)),
      );
      const latestThread = relatedThreads
        .slice()
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
      return {
        member,
        isActive:
          commTarget.kind === "global_member" && commTarget.memberId === member.memberId,
        hasUnread: relatedThreads.some((t) => (t.unreadCount ?? 0) > 0),
        hasRunningActivity: isAnyThreadTurnActive(
          relatedThreads,
          studio?.activeBotTurnsByThreadId,
          studio?.latestTurnOutcomeByThreadId,
        ),
        timeText: latestThread ? formatRelativeCommTime(latestThread.updatedAt) : "",
        summary: latestThread?.lastMessagePreview?.trim()
          ? sanitizeSupervisorPreview(
              latestThread.lastMessagePreview,
              member.title || "全局 AI 机器人",
            )
          : member.title || "全局 AI 机器人",
        onSelect: () => openGlobalMember(member.memberId),
      };
    });
  }, [
    commTarget,
    enabledMembers,
    isGlobal,
    openGlobalMember,
    qTrimmed,
    studio?.activeBotTurnsByThreadId,
    studio?.latestTurnOutcomeByThreadId,
    threads,
  ]);

  const globalGroupItems = useMemo<GlobalGroupItemVM[]>(() => {
    if (!isGlobal) return [];
    const groups = threads
      .filter((t) => t.kind === "channel" && t.archivedAt == null)
      .slice()
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const filtered = qTrimmed
      ? groups.filter((g) => (g.title || "全局群聊").toLowerCase().includes(qTrimmed))
      : groups;
    return filtered.map((group) => ({
      group,
      isActive: commTarget.kind === "global_group" && commTarget.threadId === group.id,
      hasUnread: (group.unreadCount ?? 0) > 0,
      timeText: formatRelativeCommTime(group.updatedAt),
      onSelect: () => openGlobalGroup(group.id),
    }));
  }, [commTarget, isGlobal, openGlobalGroup, qTrimmed, threads]);

  const globalMySessions = useMemo<GlobalMySessionsVM | null>(() => {
    if (!isGlobal || !effectiveSelfMemberId || projects.length === 0) return null;
    const identity = currentUser ? resolveCurrentUserIdentity(currentUser) : null;
    const displayName = identity?.displayName || DEFAULT_USER_DISPLAY_NAME_FALLBACK;
    const roleTitle =
      currentUser?.roleTitle?.trim() || identity?.roleTitle || DEFAULT_USER_ROLE_TITLE;

    const allEntries: GlobalPersonalSessionEntry[] = [];
    for (const proj of projects) {
      const slice = scopedData.projectSlices[proj.id];
      const pMembers = (slice?.members ?? []).filter((m) => m.enabled);
      const pSelfHuman =
        pMembers.find(
          (m) =>
            !isBotMemberKind(m.kind) &&
            Boolean(
              (currentMemberId && m.memberId === currentMemberId) ||
                (currentUserId &&
                  (m.userId === currentUserId || m.memberId === `user:${currentUserId}`)),
            ),
        ) ?? null;
      const pSelfMemberId = pSelfHuman?.memberId ?? effectiveSelfMemberId;
      const sliceAgents = pSelfMemberId
        ? slice?.memberAgentsByMemberId?.[pSelfMemberId] ?? []
        : [];
      const fetchedAgents = globalPersonalAgentsByProject[proj.id] ?? [];
      const mergedRecords: MemberAgentRecord[] = [];
      const seenIds = new Set<string>();
      for (const rec of [...sliceAgents, ...fetchedAgents]) {
        if (!rec.ticketId || seenIds.has(rec.ticketId)) continue;
        seenIds.add(rec.ticketId);
        mergedRecords.push(rec);
      }
      const pPersonalAgentJobs = mergedRecords.map((rec) =>
        memberAgentRecordToWorkerJobLike(rec, proj.id),
      );
      const model = buildChatSidebarModel({
        members: pMembers,
        threads: [],
        jobs: slice?.jobs ?? [],
        personalAgentJobs: pPersonalAgentJobs,
        dagTasks: [],
        liveActivityByJobId: liveActivityMap,
        telemetryByJobId: telemetryMap,
        query: "",
        filter: "all",
        activeOnly: false,
        sortMode: "recent",
        memberPrefs: {},
        currentMemberId,
        currentUserId,
        currentUser,
      });
      for (const worker of model.myAgentsNode?.workers ?? []) {
        allEntries.push({
          kind: "worker",
          id: worker.id,
          isActive: worker.isRunning,
          timestamp: worker.activityTimestamp ?? 0,
          projectId: proj.id,
          projectName: proj.name,
          memberId: pSelfMemberId,
          worker,
        });
      }
    }

    const groupTitleMatches =
      !qTrimmed || "我的会话 我发起的会话".toLowerCase().includes(qTrimmed);
    const matchedEntries = qTrimmed
      ? allEntries.filter((e) =>
          `${e.worker.title} ${e.worker.roleLabel} ${e.worker.liveSummary} ${e.projectName}`
            .toLowerCase()
            .includes(qTrimmed),
        )
      : allEntries;
    if (qTrimmed && !groupTitleMatches && matchedEntries.length === 0) {
      return null;
    }

    const visibleEntries = qTrimmed && !groupTitleMatches ? matchedEntries : allEntries;
    const workerBuckets = countExecutionBuckets(
      visibleEntries.map((e) => e.worker.executionPhase),
    );
    const activeWorkerId = commTarget.kind === "project_worker" ? commTarget.jobId : null;
    const activeSessionKey =
      commTarget.kind === "project_worker"
        ? `${commTarget.projectId}:${commTarget.jobId}`
        : null;
    const sessionSlice = sliceVisibleChildSessions(
      visibleEntries,
      extraGlobalPersonalHistory,
      activeWorkerId,
    );

    const commTargetPid =
      "projectId" in commTarget && typeof commTarget.projectId === "string"
        ? commTarget.projectId
        : null;
    const defaultProj =
      (commTargetPid ? projects.find((p) => p.id === commTargetPid) : null) ??
      (studio?.selectedProjectId
        ? projects.find((p) => p.id === studio.selectedProjectId)
        : null) ??
      projects[0]!;

    return {
      memberId: effectiveSelfMemberId,
      displayName,
      roleTitle,
      totalCount: visibleEntries.length,
      runningCount: workerBuckets.running,
      workerBuckets,
      sessionSlice,
      activeSessionKey,
      canSpawn: projects.length > 0 && Boolean(effectiveSelfMemberId),
      onSelectSession: (pid, workerId) => openWorker(workerId, pid),
      onExpandMore: () =>
        setExtraGlobalPersonalHistory((prev) => prev + CHILD_SESSION_PAGE_STEP),
      onOpenSpawnModal: () =>
        openSpawnAgentModal({
          projectId: defaultProj.id,
          projectName: defaultProj.name,
          availableProjects: projects.map((p) => ({ id: p.id, name: p.name })),
          memberId: effectiveSelfMemberId,
          memberDisplayName: displayName,
          memberRoleTitle: roleTitle,
        }),
    };
  }, [
    commTarget,
    currentMemberId,
    currentUser,
    currentUserId,
    effectiveSelfMemberId,
    extraGlobalPersonalHistory,
    globalPersonalAgentsByProject,
    isGlobal,
    liveActivityMap,
    openSpawnAgentModal,
    openWorker,
    projects,
    qTrimmed,
    scopedData.projectSlices,
    studio?.selectedProjectId,
    telemetryMap,
  ]);

  const noSearchMatches = isGlobal
    ? projectGroups.length === 0 &&
      globalBotItems.length === 0 &&
      globalGroupItems.length === 0 &&
      (!globalMySessions || !qTrimmed)
    : Boolean(qTrimmed || (mode !== "mobile" && activeOnly)) &&
      !sidebarModel.showGroupsSection &&
      !sidebarModel.showBotsSection &&
      !sidebarModel.showHumansSection &&
      !sidebarModel.showMyAgentsSection;

  return {
    scope,
    selection,
    projectSelection,
    inComm,
    scopedData,
    sidebarModel,
    effectiveDirector,
    enabledMembers,
    query,
    setQuery,
    filter,
    setFilter,
    filterLabel,
    activeOnly,
    setActiveOnly,
    sortMode,
    setSortMode,
    toggleSortMode,
    commMemberPrefs,
    effectiveHumanPrefs,
    updateCommMemberPref,
    projectNeedsYouCount,
    focusedWorkerJobId,
    botItems,
    myAgentsItem,
    globalMySessions,
    groupItems,
    globalMembers: isGlobal ? enabledMembers : [],
    globalBotItems,
    globalGroupItems,
    createGlobalGroupOpen,
    setCreateGlobalGroupOpen,
    addGlobalBotOpen,
    setAddGlobalBotOpen,
    openGlobalMember,
    openGlobalGroup,
    handleGlobalGroupCreated,
    handleGlobalBotCreated,
    projectGroups,
    noSearchMatches,
    addMemberOpen,
    setAddMemberOpen,
    handleMemberAdded,
    spawnAgentTarget,
    openSpawnAgentModal,
    closeSpawnAgentModal,
    handleMemberAgentsSpawned,
    localCreateGroupOpen,
    setLocalCreateGroupOpen,
    handleCreateGroupClick,
    handleGroupCreated,
    removeTarget,
    setRemoveTarget,
    confirmRemoveMember,
    openGlobalChat,
    openSupervisor,
    openGroup,
    openMember,
    openWorker,
    handleOpenMemberProfile,
    handleCreateMemberSession,
    expandMoreChildren,
  };
}
