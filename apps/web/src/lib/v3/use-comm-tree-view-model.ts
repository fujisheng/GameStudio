import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type Project,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api } from "../api";
import {
  createMemberSession,
  notifyCommThreadsChanged,
  type OrgThreadV3,
} from "../api-v3/threads";
import { useOptionalRightDockActions } from "../right-dock";
import { useOptionalStudio } from "../store";
import {
  CHILD_SESSION_PAGE_STEP,
  buildBotChildSessionSlice,
  buildChatSidebarModel,
  computeEffectiveHumanPrefs,
  formatRelativeCommTime,
  resolveBotNodeExpanded,
  type BotChildSessionEntry,
  type ChatBotTreeNode,
  type ChatFilterMode,
  type ChatSidebarModel,
  type ChatSortMode,
  type VisibleChildSessionsSlice,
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
  onSelectMain: () => void;
  onSelectSession: (threadId: string) => void;
  onSelectWorker: (workerId: string) => void;
  onToggleExpand: () => void;
  onExpandMoreChildren: () => void;
  onOpenProfile: (tab: "profile" | "memory" | "config") => void;
  onNewSession: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onRequestRemove?: () => void;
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
  groups: OrgThreadV3[];
  totalRunningWorkers: number;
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
  onOpenCreateGroup?: () => void;
  onSelectInlineItem?: () => void;
  onSelectionNavigate?: (selection: UnifiedCommSelection) => void;
  onThreadsMutated?: (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => void;
  onReload?: () => void;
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
  groupItems: CommGroupItemVM[];
  projectGroups: GlobalCommProjectTreeVM[];
  noSearchMatches: boolean;
  addMemberOpen: boolean;
  setAddMemberOpen: (open: boolean) => void;
  handleMemberAdded: () => void;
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
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const [localSelection, setLocalSelection] = useState<CommSelection>({ kind: "supervisor" });
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [globalPrefsByProject, setGlobalPrefsByProject] = useState<
    Record<string, Record<string, CommMemberPrefs>>
  >({});
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [localCreateGroupOpen, setLocalCreateGroupOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const qTrimmed = query.trim().toLowerCase();

  const globalProjectIds = useMemo(
    () => (isGlobal ? projects.map((p) => p.id).filter(Boolean) : []),
    [isGlobal, projects],
  );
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
  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};
  const dagTasks = projectId ? studio?.dagByProject?.[projectId]?.tasks ?? [] : [];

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
          })
        : buildChatSidebarModel({
            members,
            threads,
            jobs,
            dagTasks,
            liveActivityByJobId: liveActivityMap,
            query,
            filter: mode === "mobile" ? "all" : filter,
            activeOnly: mode === "mobile" ? false : activeOnly,
            sortMode: mode === "mobile" ? "recent" : sortMode,
            memberPrefs: commMemberPrefs,
            currentMemberId,
            currentUserId,
          }),
    [
      activeOnly,
      commMemberPrefs,
      currentMemberId,
      currentUserId,
      dagTasks,
      filter,
      isGlobal,
      jobs,
      liveActivityMap,
      members,
      mode,
      query,
      sortMode,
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
    return (v3?.needsYouItems ?? []).filter((item) => item.projectId === projectId).length;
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
      const isMainChatActive = node.isSupervisor
        ? inComm && projectSelection.kind === "supervisor"
        : inComm &&
          projectSelection.kind === "member" &&
          projectSelection.memberId === node.botKey;
      const matchedSelectedThreadId =
        !node.isSupervisor &&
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
      const isBotRowHighlighted = isMainChatActive && !isExpanded;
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
    extraHistoryByKey,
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
        const pDagTasks = studio?.dagByProject?.[proj.id]?.tasks ?? [];
        const model = buildChatSidebarModel({
          members: pMembers,
          threads: pThreads,
          jobs: pJobs,
          dagTasks: pDagTasks,
          liveActivityByJobId: liveActivityMap,
          query: "",
          filter: "all",
          activeOnly: false,
          sortMode: "recent",
          memberPrefs: {},
          currentMemberId,
          currentUserId,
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
        const hasChildMatch =
          Boolean(qTrimmed) && (matchedNodes.length > 0 || matchedGroups.length > 0);
        if (qTrimmed && !projectMatchesQuery && !hasChildMatch) continue;

        const visibleNodes = projectMatchesQuery ? baseMemberNodes : matchedNodes;
        const visibleGroups = projectMatchesQuery ? activeGroups : matchedGroups;
        const isExpanded = Boolean(expandedProjectIds[proj.id]) || hasChildMatch;
        const isProjectSupervisorActive =
          commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id;
        const attn = v3?.projectAttentionById?.[proj.id];
        const isRunning =
          Boolean(attn?.isRunning) ||
          model.totalRunningWorkers > 0 ||
          visibleNodes.some((n) => n.hasRunningActivity);

        const memberItems: CommBotTreeItemVM[] = visibleNodes.map((node) => {
          const member = node.member!;
          const isBot = node.isSupervisor ? true : isBotMemberKind(member.kind);
          const isActive = node.isSupervisor
            ? commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id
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
            commTarget.kind === "project_worker" && commTarget.projectId === proj.id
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

          return {
            projectId: proj.id,
            node,
            member,
            isBot,
            isSupervisor: node.isSupervisor,
            prefs,
            isExpanded: childSlice.visible.length > 0,
            canExpand: node.hasExpandableChildren,
            isMainChatActive: isActive,
            isBotRowHighlighted: isActive,
            selectedThreadId: activeThreadId,
            activeWorkerId,
            timeText: formatRelativeCommTime(node.latestActivityAt),
            showPendingDot: false,
            showUnreadDot: !prefs.muted && node.unreadCount > 0,
            childSlice,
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
                { expanded: !prefs.expanded },
                proj.id,
              ),
            onExpandMoreChildren: () => expandMoreChildren(childKey),
            onOpenProfile: () => handleOpenMemberProfile(member, "profile", proj.id),
            onNewSession: () => void handleCreateMemberSession(member, proj.id),
            onTogglePin: () =>
              updateCommMemberPref(member.memberId, { pinned: !prefs.pinned }, proj.id),
            onToggleMute: () =>
              updateCommMemberPref(member.memberId, { muted: !prefs.muted }, proj.id),
          };
        });

        results.push({
          project: proj,
          slice,
          isExpanded,
          isProjectSupervisorActive,
          isRunning,
          engineLabel: getProjectEngineLabel(proj.engineType),
          memberItems,
          groups: visibleGroups,
          totalRunningWorkers: model.totalRunningWorkers,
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
    currentUserId,
    expandMoreChildren,
    expandedProjectIds,
    extraHistoryByKey,
    getGlobalMemberPrefs,
    handleCreateMemberSession,
    handleOpenMemberProfile,
    isGlobal,
    liveActivityMap,
    openGroup,
    openMember,
    openSupervisor,
    openWorker,
    projects,
    qTrimmed,
    scopedData,
    studio?.dagByProject,
    updateCommMemberPref,
    v3?.projectAttentionById,
  ]);

  const noSearchMatches = isGlobal
    ? projectGroups.length === 0
    : Boolean(qTrimmed || (mode !== "mobile" && activeOnly)) &&
      !sidebarModel.showGroupsSection &&
      !sidebarModel.showBotsSection &&
      !sidebarModel.showHumansSection;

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
    groupItems,
    projectGroups,
    noSearchMatches,
    addMemberOpen,
    setAddMemberOpen,
    handleMemberAdded,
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
