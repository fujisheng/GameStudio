import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  OrgInboxMessageItem,
  StudioOverview,
  StudioOverviewFilter,
  WorkItem,
} from "@gamestudio/protocol";
import { api, type DispatchOverview } from "../api";
import { fetchStudioOverview } from "../api-v3/overview";
import { StudioContext, type ProjectViewMode, type StudioTab } from "../store";
import {
  buildNeedsYouQueue,
  buildProjectAttentionMap,
  filterProjectNeedsYouItems,
  filterVisibleNeedsYouItems,
  type NeedsYouItem,
  type OrgInboxLike,
  type ProjectAttentionSummary,
} from "./needs-you";
import {
  normalizeWorkDetailSubTab,
  setWorkCol2SelectedItemId,
  setWorkDetailSubTab,
} from "./work-col2-store";
import {
  buildTurnBasedInbox,
  useInboxReadIds,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "./inbox-sections";
import { selectDocsWikiPath } from "./docs-col2-store";
import { useInboxCol2Store } from "./inbox-col2-store";
import {
  setAllProjectsBoardSubView,
  setAllProjectsCommSubView,
  setGlobalBoardProjectFilter,
  setGlobalCommTarget,
  setGlobalCrossBoardView,
  setGlobalDocTarget,
  setGlobalStandaloneTaskProjectId,
  setGlobalTaskTarget,
  type WorkspaceScope,
} from "./workspace-scope";
import {
  deriveWorkspaceMode,
  normalizeWorkDetailSubTabForLegacy,
  readAllProjectsScope,
  readBoardLastSubview,
  readBoardView,
  readCommPrefs,
  readCommSelection,
  readGlobalFilter,
  readPinnedProjectIds,
  readStartupPreference,
  writeAllProjectsScope,
  writeBoardLastSubview,
  writeBoardView,
  writeCommPrefs,
  writeCommSelection,
  writeGlobalFilter,
  writeStartupPreference,
  PINNED_PROJECTS_KEY,
  type BoardView,
  type CommMemberPrefs,
  type CommSelection,
  type GlobalOverviewFilter,
  type StandaloneWorkView,
  type StartupPreference,
  type WorkDetailTargetSubTab,
  type WorkspaceMode,
} from "./workspace-state";

export type TeamSectionTab =
  | "members"
  | "org_graph"
  | "proposals"
  | "costs"
  | "automations"
  | "channels";

export type ActiveDomainV5 =
  | "inbox"
  | "comm"
  | "work"
  | "tasks"
  | "board"
  | "docs"
  | "team"
  | "preview"
  | "studio"
  | "settings";

export function normalizeActiveDomainV5(
  domain: ActiveDomainV5,
): Exclude<ActiveDomainV5, "work"> {
  return domain === "work" ? "tasks" : domain;
}

export interface EnterProjectTasksOptions {
  navigationMode?: "peer" | "drill";
  itemId?: string | null;
  subTab?: WorkDetailTargetSubTab | null;
  standaloneReportId?: string | null;
  standaloneWorkView?: StandaloneWorkView;
}

export interface EnterProjectBoardOptions {
  navigationMode?: "peer" | "drill";
  view?: BoardView;
  itemId?: string | null;
  subTab?: WorkDetailTargetSubTab | null;
  standaloneReportId?: string | null;
  standaloneWorkView?: StandaloneWorkView;
  autoCollapseCol2?: boolean;
}

export type DocsSegmentV5 = "all" | "wiki" | "reports";

export type TeamSubViewV5 = TeamSectionTab | "skills" | "project_settings";

export type StudioToolV5 =
  | "overview"
  | "global_chat"
  | "studio"
  | "discussions"
  | "workflows"
  | "capabilities"
  | "member_templates"
  | "nodes"
  | "users";

export function deriveActiveDomain(
  activeTab: StudioTab,
  projectViewMode: ProjectViewMode,
  workDomainMode: "work" | "tasks" | "board" = "work",
): ActiveDomainV5 {
  if (activeTab === "triage" || activeTab === "inbox") return "inbox";
  if (activeTab === "settings") return "settings";
  if (
    activeTab === "global_home" ||
    activeTab === "global_board" ||
    activeTab === "global_chat" ||
    activeTab === "studio" ||
    activeTab === "discussions" ||
    activeTab === "workflows" ||
    activeTab === "capabilities" ||
    activeTab === "member_templates" ||
    activeTab === "nodes" ||
    activeTab === "users" ||
    activeTab === "dashboard"
  ) {
    return "studio";
  }
  if (activeTab === "chats") return "comm";
  if (activeTab === "board") return workDomainMode;
  // activeTab === "chat" (project workspace)
  if (projectViewMode === "comm" || projectViewMode === "chat") return "comm";
  if (projectViewMode === "knowledge") return "docs";
  if (projectViewMode === "team" || projectViewMode === "skills") return "team";
  if (projectViewMode === "preview") return "preview";
  return workDomainMode;
}

export function deriveStudioTool(activeTab: StudioTab): StudioToolV5 {
  switch (activeTab) {
    case "global_chat":
      return "global_chat";
    case "studio":
      return "studio";
    case "discussions":
      return "discussions";
    case "workflows":
      return "workflows";
    case "capabilities":
      return "capabilities";
    case "member_templates":
      return "member_templates";
    case "nodes":
      return "nodes";
    case "users":
      return "users";
    default:
      return "overview";
  }
}

export interface WorkspaceV3ContextValue {
  activeDomain: ActiveDomainV5;
  setActiveDomain: (domain: ActiveDomainV5, options?: { projectId?: string }) => void;
  selectedWorkItemId: string | null;
  setSelectedWorkItemId: (id: string | null) => void;
  selectedWorkDetailSubTab: WorkDetailTargetSubTab;
  setSelectedWorkDetailSubTab: (tab: WorkDetailTargetSubTab) => void;
  selectedStandaloneReportId: string | null;
  setSelectedStandaloneReportId: (taskId: string | null) => void;
  standaloneWorkView: StandaloneWorkView;
  setStandaloneWorkView: (view: StandaloneWorkView) => void;
  openStandaloneReport: (projectId: string, taskId: string) => void;
  openWorkRollup: (projectId: string) => void;
  openStandaloneCreativePlan: (projectId: string, planId: string) => void;
  clearWorkDetailAndStandalone: () => void;
  /** @deprecated Docs domain is unified under knowledge; retained for W3 migration safety. */
  docsSegment: DocsSegmentV5;
  /** @deprecated Docs domain is unified under knowledge; retained for W3 migration safety. */
  setDocsSegment: (segment: DocsSegmentV5) => void;
  teamSubView: TeamSubViewV5;
  setTeamSubView: (subView: TeamSubViewV5) => void;
  studioTool: StudioToolV5;
  setStudioTool: (tool: StudioToolV5) => void;
  startupPref: StartupPreference;
  setStartupPref: (pref: StartupPreference) => void;
  workspaceMode: WorkspaceMode;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  boardView: BoardView;
  setBoardView: (view: BoardView) => void;
  teamSectionByProject: Record<string, TeamSectionTab>;
  getProjectTeamSection: (projectId: string) => TeamSectionTab;
  setProjectTeamSection: (projectId: string, section: TeamSectionTab) => void;
  commSelection: CommSelection;
  setCommSelection: (sel: CommSelection) => void;
  commMemberPrefs: Record<string, CommMemberPrefs>;
  updateCommMemberPref: (memberId: string, patch: Partial<CommMemberPrefs>) => void;
  globalFilter: GlobalOverviewFilter;
  setGlobalFilter: (filter: GlobalOverviewFilter) => void;
  pinnedProjectIds: string[];
  togglePinnedProject: (projectId: string) => void;
  overview: StudioOverview | null;
  overviewLoading: boolean;
  overviewError: string | null;
  refreshOverview: (filterOverride?: GlobalOverviewFilter) => Promise<void>;
  orgInbox: OrgInboxLike | null;
  refreshOrgInbox: () => Promise<void>;
  needsYouItems: NeedsYouItem[];
  visibleNeedsYouItems: NeedsYouItem[];
  projectNeedsYouItems: NeedsYouItem[];
  needsYouCount: number;
  projectAttentionById: Record<string, ProjectAttentionSummary>;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  notificationCenterOpen: boolean;
  setNotificationCenterOpen: (open: boolean) => void;
  openNotificationCenter: () => void;
  switchProjectPreservingView: (projectId: string) => void;
  isAllProjectsScope: boolean;
  scope: WorkspaceScope;
  selectAllProjectsScope: () => void;
  selectSingleProjectScope: (projectId: string) => void;
  enterProjectTasks: (
    projectId: string,
    options?: EnterProjectTasksOptions,
  ) => void;
  enterProjectBoard: (
    projectId: string,
    options?: EnterProjectBoardOptions,
  ) => void;
  enterProjectComm: (
    projectId: string,
    options?: { navigationMode?: "peer" | "drill"; selection?: CommSelection },
  ) => void;
  openGlobalOverview: (filter?: GlobalOverviewFilter) => void;
}

const WorkspaceV3Context = createContext<WorkspaceV3ContextValue | null>(null);

export function WorkspaceV3Provider({ children }: { children: ReactNode }) {
  const studio = useContext(StudioContext);
  const authStatus = studio?.authStatus ?? "unauthenticated";
  const projects = studio?.projects ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const projectViewMode = studio?.projectViewMode ?? "overview";
  const dispatchOverview: DispatchOverview = studio?.dispatchOverview ?? {
    projects: [],
    pendingDecisions: [],
    pendingEvolutions: [],
  };
  const inbox = studio?.inbox ?? { blockers: [], gates: [] };
  const globalBoardVersion = studio?.globalBoardVersion ?? 0;
  const orgInboxVersion = studio?.orgInboxVersion ?? 0;
  const workItemsVersionSum = useMemo(
    () =>
      Object.values(studio?.workItemsVersionByProject ?? {}).reduce(
        (sum, v) => sum + (typeof v === "number" ? v : 0),
        0,
      ),
    [studio?.workItemsVersionByProject],
  );
  const dispatchOverviewFingerprint = useMemo(
    () =>
      `${(dispatchOverview.pendingDecisions ?? []).length}|${(
        dispatchOverview.projects ?? []
      )
        .map(
          (p) =>
            `${p.projectId}:${p.status}:${p.runningCount ?? p.activeWorkersCount ?? 0}:${p.pendingDecisionCount ?? 0}`,
        )
        .join(",")}`,
    [dispatchOverview.pendingDecisions, dispatchOverview.projects],
  );
  const currentProjectId =
    selectedProjectId && selectedProjectId !== "all" ? selectedProjectId : "";

  const [startupPref, setStartupPrefState] = useState<StartupPreference>(() =>
    readStartupPreference(),
  );
  const [globalFilter, setGlobalFilterState] = useState<GlobalOverviewFilter>(() =>
    readGlobalFilter(),
  );
  const [boardViewByProject, setBoardViewByProject] = useState<
    Record<string, BoardView>
  >({});
  const [teamSectionByProject, setTeamSectionByProject] = useState<
    Record<string, TeamSectionTab>
  >({});
  const [selectedWorkItemId, setSelectedWorkItemId] = useState<string | null>(null);
  const [selectedWorkDetailSubTab, setSelectedWorkDetailSubTab] =
    useState<WorkDetailTargetSubTab>("overview");
  const [selectedStandaloneReportId, setSelectedStandaloneReportId] = useState<
    string | null
  >(null);
  const [standaloneWorkView, setStandaloneWorkView] =
    useState<StandaloneWorkView>(null);
  const [docsSegment, setDocsSegment] = useState<DocsSegmentV5>("wiki");
  const [workEntryDomain, setWorkEntryDomain] = useState<"work" | "tasks" | "board">("work");
  const [isAllProjectsScope, setIsAllProjectsScope] = useState<boolean>(() =>
    readAllProjectsScope(),
  );
  const isAllProjectsScopeRef = useRef<boolean>(isAllProjectsScope);
  isAllProjectsScopeRef.current = isAllProjectsScope;
  const scope = useMemo<WorkspaceScope>(
    () =>
      isAllProjectsScope
        ? { kind: "all" }
        : { kind: "project", projectId: currentProjectId },
    [currentProjectId, isAllProjectsScope],
  );
  const col2AutoCollapsedForBoardRef = useRef<boolean>(false);
  const [teamSubViewState, setTeamSubViewState] = useState<TeamSubViewV5>("members");
  const [commSelByProject, setCommSelByProject] = useState<
    Record<string, CommSelection>
  >({});
  const [commPrefsByProject, setCommPrefsByProject] = useState<
    Record<string, Record<string, CommMemberPrefs>>
  >({});
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>(() =>
    readPinnedProjectIds(),
  );
  const [overview, setOverview] = useState<StudioOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [orgInbox, setOrgInbox] = useState<OrgInboxLike | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [notificationCenterOpen, setNotificationCenterOpen] = useState(false);
  const openNotificationCenter = useCallback(() => {
    setNotificationCenterOpen(true);
  }, []);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const dispatchOverviewRef = useRef(dispatchOverview);
  dispatchOverviewRef.current = dispatchOverview;
  const globalFilterRef = useRef(globalFilter);
  globalFilterRef.current = globalFilter;

  const setStartupPref = useCallback((pref: StartupPreference) => {
    setStartupPrefState(pref);
    writeStartupPreference(pref);
  }, []);

  const setGlobalFilter = useCallback((filter: GlobalOverviewFilter) => {
    setGlobalFilterState(filter);
    globalFilterRef.current = filter;
    writeGlobalFilter(filter);
  }, []);

  const togglePinnedProject = useCallback((projectId: string) => {
    setPinnedProjectIds((prev) => {
      const next = prev.includes(projectId)
        ? prev.filter((id) => id !== projectId)
        : [projectId, ...prev];
      try {
        window.localStorage.setItem(PINNED_PROJECTS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const boardView = useMemo<BoardView>(() => {
    if (!currentProjectId) return "kanban";
    return boardViewByProject[currentProjectId] ?? readBoardView(currentProjectId);
  }, [boardViewByProject, currentProjectId]);

  const setBoardView = useCallback(
    (view: BoardView) => {
      if (!currentProjectId) return;
      writeBoardView(currentProjectId, view);
      setBoardViewByProject((prev) => ({ ...prev, [currentProjectId]: view }));
    },
    [currentProjectId],
  );

  const getProjectTeamSection = useCallback(
    (projectId: string): TeamSectionTab => teamSectionByProject[projectId] ?? "members",
    [teamSectionByProject],
  );

  const setProjectTeamSection = useCallback(
    (projectId: string, section: TeamSectionTab) => {
      if (!projectId) return;
      setTeamSectionByProject((prev) => ({ ...prev, [projectId]: section }));
    },
    [],
  );

  const commSelection = useMemo<CommSelection>(() => {
    if (!currentProjectId) return { kind: "supervisor" };
    return (
      commSelByProject[currentProjectId] ?? readCommSelection(currentProjectId)
    );
  }, [commSelByProject, currentProjectId]);

  const setCommSelection = useCallback(
    (sel: CommSelection) => {
      if (!currentProjectId) return;
      writeCommSelection(currentProjectId, sel);
      setCommSelByProject((prev) => ({ ...prev, [currentProjectId]: sel }));
    },
    [currentProjectId],
  );

  const commMemberPrefs = useMemo<Record<string, CommMemberPrefs>>(() => {
    if (!currentProjectId) return {};
    return (
      commPrefsByProject[currentProjectId] ?? readCommPrefs(currentProjectId)
    );
  }, [commPrefsByProject, currentProjectId]);

  const updateCommMemberPref = useCallback(
    (memberId: string, patch: Partial<CommMemberPrefs>) => {
      if (!currentProjectId || !memberId) return;
      setCommPrefsByProject((prev) => {
        const current = prev[currentProjectId] ?? readCommPrefs(currentProjectId);
        const nextProjectPrefs = {
          ...current,
          [memberId]: { ...(current[memberId] ?? {}), ...patch },
        };
        writeCommPrefs(currentProjectId, nextProjectPrefs);
        return { ...prev, [currentProjectId]: nextProjectPrefs };
      });
    },
    [currentProjectId],
  );

  // Persist last board subview whenever the user is in a board-mode subview.
  useEffect(() => {
    if (!currentProjectId) return;
    if (deriveWorkspaceMode(projectViewMode) === "board") {
      writeBoardLastSubview(currentProjectId, projectViewMode);
    }
  }, [currentProjectId, projectViewMode]);

  const workspaceMode = useMemo<WorkspaceMode>(
    () => deriveWorkspaceMode(projectViewMode),
    [projectViewMode],
  );

  const setWorkspaceMode = useCallback(
    (mode: WorkspaceMode) => {
      if (!studio) return;
      if (mode === "comm") {
        if (currentProjectId && deriveWorkspaceMode(projectViewMode) === "board") {
          writeBoardLastSubview(currentProjectId, projectViewMode);
        }
        studio.setProjectViewMode?.("comm");
        return;
      }
      const restored = currentProjectId
        ? readBoardLastSubview(currentProjectId)
        : "overview";
      studio.setProjectViewMode?.(restored);
    },
    [currentProjectId, projectViewMode, studio],
  );

  const refreshOverview = useCallback(
    async (filterOverride?: GlobalOverviewFilter) => {
      if (authStatus !== "authenticated") return;
      const filter = (filterOverride ?? globalFilterRef.current) as StudioOverviewFilter;
      setOverviewLoading(true);
      setOverviewError(null);
      try {
        const data = await fetchStudioOverview(filter, {
          projects: projectsRef.current,
          dispatchOverview: dispatchOverviewRef.current,
        });
        if (filterOverride === undefined || filterOverride === globalFilterRef.current) {
          setOverview(data);
        }
      } catch (err) {
        setOverviewError(
          err instanceof Error ? err.message : "无法加载全局总览",
        );
      } finally {
        setOverviewLoading(false);
      }
    },
    [authStatus],
  );

  const refreshOrgInbox = useCallback(async () => {
    if (authStatus !== "authenticated") return;
    if (typeof api.getPersonalOrgInbox !== "function") return;
    try {
      const res = await api.getPersonalOrgInbox(false);
      setOrgInbox(res);
    } catch {
      // Optional endpoint; degrade silently when unavailable
    }
  }, [authStatus]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      setOverview(null);
      setOrgInbox(null);
      return;
    }
    void refreshOverview(globalFilter);
  }, [
    authStatus,
    globalFilter,
    globalBoardVersion,
    workItemsVersionSum,
    dispatchOverviewFingerprint,
    projects.length,
    refreshOverview,
  ]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void refreshOrgInbox();
  }, [authStatus, orgInboxVersion, refreshOrgInbox]);

  const prevContextProjectIdRef = useRef<string>(currentProjectId);
  useEffect(() => {
    const prev = prevContextProjectIdRef.current;
    prevContextProjectIdRef.current = currentProjectId;
    if (prev && prev !== currentProjectId) {
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView(null);
    }
  }, [currentProjectId]);

  const pendingWorkRouteTarget = studio?.pendingWorkRouteTarget ?? null;
  const clearPendingWorkRouteTarget = studio?.clearPendingWorkRouteTarget;
  const studioSetCol2Open = studio?.setCol2Open;
  const studioSetSelectedCreativePlanId = studio?.setSelectedCreativePlanId;
  const lastAppliedWorkRouteNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!pendingWorkRouteTarget) return;
    if (pendingWorkRouteTarget.nonce === lastAppliedWorkRouteNonceRef.current) return;
    lastAppliedWorkRouteNonceRef.current = pendingWorkRouteTarget.nonce;

    const pid = pendingWorkRouteTarget.projectId;
    const hasTasksDetailTarget = Boolean(
      pendingWorkRouteTarget.workItemId ||
        pendingWorkRouteTarget.standaloneReportId ||
        pendingWorkRouteTarget.standaloneWorkView ||
        pendingWorkRouteTarget.creativePlanId,
    );
    if (hasTasksDetailTarget) {
      if (isAllProjectsScopeRef.current) {
        if (pid && pendingWorkRouteTarget.workItemId) {
          setGlobalTaskTarget({
            projectId: pid,
            itemId: pendingWorkRouteTarget.workItemId,
            subTab: pendingWorkRouteTarget.subTab
              ? normalizeWorkDetailSubTab(pendingWorkRouteTarget.subTab)
              : undefined,
          });
          setGlobalStandaloneTaskProjectId(null);
        } else if (
          pid &&
          (pendingWorkRouteTarget.standaloneReportId ||
            pendingWorkRouteTarget.standaloneWorkView ||
            pendingWorkRouteTarget.creativePlanId)
        ) {
          setGlobalStandaloneTaskProjectId(pid);
          setGlobalTaskTarget(null);
        }
      }
      setWorkEntryDomain("tasks");
      if (col2AutoCollapsedForBoardRef.current) {
        col2AutoCollapsedForBoardRef.current = false;
        studioSetCol2Open?.(true);
      }
    }
    if (pendingWorkRouteTarget.workItemId) {
      setSelectedWorkItemId(pendingWorkRouteTarget.workItemId);
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView(null);
      if (pendingWorkRouteTarget.subTab) {
        setSelectedWorkDetailSubTab(pendingWorkRouteTarget.subTab);
        if (pid) {
          setWorkDetailSubTab(
            pid,
            pendingWorkRouteTarget.workItemId,
            normalizeWorkDetailSubTabForLegacy(pendingWorkRouteTarget.subTab),
          );
        }
      }
      if (pendingWorkRouteTarget.creativePlanId) {
        studioSetSelectedCreativePlanId?.(pendingWorkRouteTarget.creativePlanId);
      }
      if (pid) setWorkCol2SelectedItemId(pid, pendingWorkRouteTarget.workItemId);
    } else if (pendingWorkRouteTarget.standaloneReportId) {
      setSelectedWorkItemId(null);
      setStandaloneWorkView(null);
      setSelectedStandaloneReportId(pendingWorkRouteTarget.standaloneReportId);
      if (pid) setWorkCol2SelectedItemId(pid, null);
    } else if (pendingWorkRouteTarget.standaloneWorkView) {
      setSelectedWorkItemId(null);
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView(pendingWorkRouteTarget.standaloneWorkView);
      if (pendingWorkRouteTarget.creativePlanId) {
        studioSetSelectedCreativePlanId?.(pendingWorkRouteTarget.creativePlanId);
      }
      if (pid) setWorkCol2SelectedItemId(pid, null);
    } else if (pendingWorkRouteTarget.creativePlanId) {
      setSelectedWorkItemId(null);
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView("creative_plan");
      studioSetSelectedCreativePlanId?.(pendingWorkRouteTarget.creativePlanId);
      if (pid) setWorkCol2SelectedItemId(pid, null);
    }
    clearPendingWorkRouteTarget?.(pendingWorkRouteTarget.nonce);
  }, [
    clearPendingWorkRouteTarget,
    pendingWorkRouteTarget,
    studioSetCol2Open,
    studioSetSelectedCreativePlanId,
  ]);

  const clearWorkDetailAndStandalone = useCallback(() => {
    setSelectedWorkItemId(null);
    setSelectedStandaloneReportId(null);
    setStandaloneWorkView(null);
    if (currentProjectId) {
      setWorkCol2SelectedItemId(currentProjectId, null);
    }
  }, [currentProjectId]);

  const openStandaloneReport = useCallback(
    (projectId: string, taskId: string) => {
      if (!projectId || !taskId) return;
      if (isAllProjectsScopeRef.current) {
        setGlobalStandaloneTaskProjectId(projectId);
        setGlobalTaskTarget(null);
      }
      setWorkEntryDomain("tasks");
      if (col2AutoCollapsedForBoardRef.current) {
        col2AutoCollapsedForBoardRef.current = false;
        studio?.setCol2Open?.(true);
      }
      setSelectedWorkItemId(null);
      setStandaloneWorkView(null);
      setSelectedStandaloneReportId(taskId);
      setWorkCol2SelectedItemId(projectId, null);
      studio?.setSelectedTaskReportId?.(taskId);
      studio?.openProjectView?.(projectId, "board", { navigationMode: "drill" });
    },
    [studio],
  );

  const openWorkRollup = useCallback(
    (projectId: string) => {
      if (!projectId) return;
      if (isAllProjectsScopeRef.current) {
        setGlobalStandaloneTaskProjectId(projectId);
        setGlobalTaskTarget(null);
      }
      setWorkEntryDomain("tasks");
      if (col2AutoCollapsedForBoardRef.current) {
        col2AutoCollapsedForBoardRef.current = false;
        studio?.setCol2Open?.(true);
      }
      setSelectedWorkItemId(null);
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView("rollup");
      setWorkCol2SelectedItemId(projectId, null);
      studio?.setSelectedTaskReportId?.(null);
      studio?.openProjectView?.(projectId, "board", { navigationMode: "drill" });
    },
    [studio],
  );

  const openStandaloneCreativePlan = useCallback(
    (projectId: string, planId: string) => {
      if (!projectId || !planId) return;
      if (isAllProjectsScopeRef.current) {
        setGlobalStandaloneTaskProjectId(projectId);
        setGlobalTaskTarget(null);
      }
      setWorkEntryDomain("tasks");
      if (col2AutoCollapsedForBoardRef.current) {
        col2AutoCollapsedForBoardRef.current = false;
        studio?.setCol2Open?.(true);
      }
      setSelectedWorkItemId(null);
      setSelectedStandaloneReportId(null);
      setStandaloneWorkView("creative_plan");
      setWorkCol2SelectedItemId(projectId, null);
      studio?.setSelectedCreativePlanId?.(planId);
      studio?.openProjectView?.(projectId, "board", { navigationMode: "drill" });
    },
    [studio],
  );

  const restoreCol2IfAutoCollapsed = useCallback(() => {
    if (col2AutoCollapsedForBoardRef.current) {
      col2AutoCollapsedForBoardRef.current = false;
      studio?.setCol2Open?.(true);
    }
  }, [studio]);

  const enterProjectTasks = useCallback(
    (projectId: string, options?: EnterProjectTasksOptions) => {
      if (!studio) return;
      setWorkEntryDomain("tasks");
      restoreCol2IfAutoCollapsed();
      if (options?.itemId !== undefined) {
        setSelectedWorkItemId(options.itemId);
        setWorkCol2SelectedItemId(projectId, options.itemId);
        if (isAllProjectsScopeRef.current) {
          setGlobalTaskTarget(
            options.itemId
              ? {
                  projectId,
                  itemId: options.itemId,
                  subTab: options.subTab
                    ? normalizeWorkDetailSubTab(options.subTab)
                    : undefined,
                }
              : null,
          );
          if (options.itemId) {
            setGlobalStandaloneTaskProjectId(null);
          }
        }
        if (options.itemId) {
          setSelectedStandaloneReportId(null);
          setStandaloneWorkView(null);
          if (options.subTab) {
            setSelectedWorkDetailSubTab(options.subTab);
            setWorkDetailSubTab(
              projectId,
              options.itemId,
              normalizeWorkDetailSubTabForLegacy(options.subTab),
            );
          }
        }
      }
      if (options?.standaloneReportId !== undefined) {
        setSelectedStandaloneReportId(options.standaloneReportId);
        if (options.standaloneReportId) {
          if (isAllProjectsScopeRef.current) {
            setGlobalStandaloneTaskProjectId(projectId);
            setGlobalTaskTarget(null);
          }
          setSelectedWorkItemId(null);
          setStandaloneWorkView(null);
          setWorkCol2SelectedItemId(projectId, null);
          studio.setSelectedTaskReportId?.(options.standaloneReportId);
        }
      }
      if (options?.standaloneWorkView !== undefined) {
        setStandaloneWorkView(options.standaloneWorkView);
        if (options.standaloneWorkView) {
          if (isAllProjectsScopeRef.current) {
            setGlobalStandaloneTaskProjectId(projectId);
            setGlobalTaskTarget(null);
          }
          setSelectedWorkItemId(null);
          setSelectedStandaloneReportId(null);
          setWorkCol2SelectedItemId(projectId, null);
        }
      }
      if (studio.openProjectView) {
        studio.openProjectView(projectId, "board", {
          navigationMode: options?.navigationMode ?? "drill",
        });
      } else {
        studio.setSelectedProjectId?.(projectId);
        studio.setProjectViewMode?.("board");
        studio.setActiveTab?.("chat");
      }
    },
    [restoreCol2IfAutoCollapsed, studio],
  );

  const enterProjectBoard = useCallback(
    (projectId: string, options?: EnterProjectBoardOptions) => {
      if (!studio) return;
      if (options?.view) {
        writeBoardView(projectId, options.view);
        setBoardViewByProject((prev) => ({ ...prev, [projectId]: options.view! }));
      }
      if (options?.itemId !== undefined) {
        setSelectedWorkItemId(options.itemId);
        setWorkCol2SelectedItemId(projectId, options.itemId);
        if (isAllProjectsScopeRef.current) {
          setGlobalTaskTarget(
            options.itemId
              ? {
                  projectId,
                  itemId: options.itemId,
                  subTab: options.subTab
                    ? normalizeWorkDetailSubTab(options.subTab)
                    : undefined,
                }
              : null,
          );
          if (options.itemId) {
            setGlobalStandaloneTaskProjectId(null);
          }
        }
        if (options.itemId) {
          setSelectedStandaloneReportId(null);
          setStandaloneWorkView(null);
          if (options.subTab) {
            setSelectedWorkDetailSubTab(options.subTab);
            setWorkDetailSubTab(
              projectId,
              options.itemId,
              normalizeWorkDetailSubTabForLegacy(options.subTab),
            );
          }
        }
      }
      if (options?.standaloneReportId !== undefined) {
        setSelectedStandaloneReportId(options.standaloneReportId);
        if (options.standaloneReportId) {
          if (isAllProjectsScopeRef.current) {
            setGlobalStandaloneTaskProjectId(projectId);
            setGlobalTaskTarget(null);
          }
          setSelectedWorkItemId(null);
          setStandaloneWorkView(null);
          setWorkCol2SelectedItemId(projectId, null);
          studio.setSelectedTaskReportId?.(options.standaloneReportId);
        }
      }
      if (options?.standaloneWorkView !== undefined) {
        setStandaloneWorkView(options.standaloneWorkView);
        if (options.standaloneWorkView) {
          if (isAllProjectsScopeRef.current) {
            setGlobalStandaloneTaskProjectId(projectId);
            setGlobalTaskTarget(null);
          }
          setSelectedWorkItemId(null);
          setSelectedStandaloneReportId(null);
          setWorkCol2SelectedItemId(projectId, null);
        }
      }
      const hasDetailTarget = Boolean(
        options?.itemId ||
          options?.standaloneReportId ||
          options?.standaloneWorkView,
      );
      if (isAllProjectsScopeRef.current && !hasDetailTarget) {
        setGlobalBoardProjectFilter(projectId);
        if (options?.view && options.view !== "overview") {
          setGlobalCrossBoardView(options.view);
        }
        setAllProjectsBoardSubView("cross_board");
        setWorkEntryDomain("board");
        setSelectedWorkItemId(null);
        setSelectedStandaloneReportId(null);
        setStandaloneWorkView(null);
        setWorkCol2SelectedItemId(projectId, null);
        studio.setActiveTab?.("global_board", {
          navigationMode: options?.navigationMode ?? "peer",
        });
        return;
      }
      if (hasDetailTarget) {
        if (isAllProjectsScopeRef.current) {
          if (options?.itemId) {
            setGlobalTaskTarget({
              projectId,
              itemId: options.itemId,
              subTab: options.subTab
                ? normalizeWorkDetailSubTab(options.subTab)
                : undefined,
            });
            setGlobalStandaloneTaskProjectId(null);
          } else {
            setGlobalStandaloneTaskProjectId(projectId);
            setGlobalTaskTarget(null);
          }
        }
        setWorkEntryDomain("tasks");
        restoreCol2IfAutoCollapsed();
      } else {
        setWorkEntryDomain("board");
        setSelectedWorkItemId(null);
        setSelectedStandaloneReportId(null);
        setStandaloneWorkView(null);
        setWorkCol2SelectedItemId(projectId, null);
        const shouldCollapseCol2 = options?.autoCollapseCol2 ?? true;
        if (shouldCollapseCol2 && studio.col2Open !== false) {
          col2AutoCollapsedForBoardRef.current = true;
          studio.setCol2Open?.(false);
        }
      }
      const nextViewMode: ProjectViewMode = hasDetailTarget
        ? "board"
        : "overview";
      if (studio.openProjectView) {
        studio.openProjectView(projectId, nextViewMode, {
          navigationMode: options?.navigationMode ?? "drill",
        });
      } else {
        studio.setSelectedProjectId?.(projectId);
        studio.setProjectViewMode?.(nextViewMode);
        studio.setActiveTab?.("chat");
      }
    },
    [restoreCol2IfAutoCollapsed, studio],
  );

  const enterProjectComm = useCallback(
    (
      projectId: string,
      options?: { navigationMode?: "peer" | "drill"; selection?: CommSelection },
    ) => {
      if (!studio) return;
      if (options?.selection) {
        writeCommSelection(projectId, options.selection);
        setCommSelByProject((prev) => ({
          ...prev,
          [projectId]: options.selection!,
        }));
      }
      if (isAllProjectsScopeRef.current) {
        const sel = options?.selection;
        if (sel?.kind === "member") {
          setGlobalCommTarget({
            kind: "project_member",
            projectId,
            memberId: sel.memberId,
            threadId: sel.threadId,
          });
        } else if (sel?.kind === "group") {
          setGlobalCommTarget({
            kind: "project_group",
            projectId,
            threadId: sel.threadId,
          });
        } else {
          setGlobalCommTarget({
            kind: "project_supervisor",
            projectId,
          });
        }
        setAllProjectsCommSubView("global_chat");
        studio.setActiveTab?.("global_chat", {
          navigationMode: options?.navigationMode ?? "peer",
        });
        return;
      }
      if (studio.openProjectView) {
        studio.openProjectView(projectId, "comm", {
          navigationMode: options?.navigationMode ?? "drill",
        });
      } else {
        studio.setSelectedProjectId?.(projectId);
        studio.setProjectViewMode?.("comm");
        studio.setActiveTab?.("chat");
      }
    },
    [studio],
  );

  const openGlobalOverview = useCallback(
    (filter?: GlobalOverviewFilter) => {
      if (filter) {
        setGlobalFilter(filter);
      }
      studio?.setActiveTab?.("global_board");
    },
    [setGlobalFilter, studio],
  );

  const switchProjectPreservingView = useCallback(
    (projectId: string) => {
      if (!studio || !projectId) return;
      if (projectViewMode === "comm" || projectViewMode === "chat") {
        enterProjectComm(projectId, {
          navigationMode: "peer",
          selection: { kind: "supervisor" },
        });
        return;
      }
      if (
        projectViewMode === "reports" ||
        projectViewMode === "knowledge" ||
        projectViewMode === "team" ||
        projectViewMode === "skills" ||
        projectViewMode === "preview" ||
        projectViewMode === "board" ||
        projectViewMode === "overview"
      ) {
        if (typeof studio.switchProjectPreservingView === "function") {
          studio.switchProjectPreservingView(projectId, {
            navigationMode: "peer",
          });
        } else {
          studio.openProjectView?.(projectId, projectViewMode, {
            navigationMode: "peer",
          });
        }
        return;
      }
      enterProjectBoard(projectId, { navigationMode: "peer" });
    },
    [enterProjectBoard, enterProjectComm, projectViewMode, studio],
  );

  const needsYouItems = useMemo<NeedsYouItem[]>(() => {
    const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
    return buildNeedsYouQueue({
      dispatchInbox: (dispatchOverview.pendingDecisions ?? []).map((dm) => ({
        messageId: dm.messageId,
        projectId: dm.projectId,
        projectName: dm.projectName || projectNameById.get(dm.projectId),
        scope: dm.scope,
        title: dm.title,
        prompt: dm.question,
        options: dm.options,
        createdAt: dm.createdAt,
        mergeConflictBrief: (dm.mergeConflictBrief ?? null) as Record<string, unknown> | null,
        conflictingFiles: dm.conflictingFiles,
      })),
      orgInbox,
      workItems: (overview?.needsYouWorkItems ?? []).map((wi) => ({
        id: wi.id,
        projectId: wi.projectId,
        projectName: wi.projectName,
        number: wi.number,
        key: wi.key,
        title: wi.title,
        question: wi.question,
        summary: wi.summary,
        status: wi.status,
        options: wi.options,
        needsYouPayload: wi.dispatchMessageId
          ? { dispatchMessageId: wi.dispatchMessageId }
          : undefined,
        assignee: wi.assignee,
        createdAt: wi.createdAt,
        updatedAt: wi.updatedAt,
      })),
      evolution: (dispatchOverview.pendingEvolutions ?? []).map((ev) => ({
        id: ev.id,
        projectId: ev.projectId,
        projectName:
          ev.projectName || (ev.projectId ? projectNameById.get(ev.projectId) : undefined),
        sourceJobId: ev.sourceJobId ?? null,
        title: ev.title,
        summary: ev.rationaleMd,
        rationale: ev.rationaleMd,
        proposalKind: ev.proposalKind,
        triggerKind: ev.triggerKind,
        verificationStatus: ev.verificationStatus,
        verificationLog: ev.verificationLog,
        targetRef: ev.targetRef,
        slug: ev.slug,
        createdAt: ev.createdAt,
      })),
      gates: (inbox.gates ?? []).map((g) => ({
        id: g.id,
        projectId: g.projectId ?? null,
        projectName: g.projectName ?? null,
        taskId: g.taskId ?? null,
        taskTitle: g.taskTitle ?? null,
        summary: g.summaryMd || g.title,
        gateType: g.gateType ?? null,
        onApprove: g.onApprove ?? null,
        artifactIds: g.artifactIds,
        createdAt: g.createdAt,
      })),
      blockers: (inbox.blockers ?? []).map((b) => ({
        id: b.id,
        taskId: b.taskId ?? null,
        projectId: b.projectId ?? null,
        projectName: b.projectName ?? null,
        taskTitle: b.taskTitle,
        reason: b.detailMd || b.title || "任务已阻塞",
        category: b.category ?? null,
        suggestedOptions: b.suggestedOptions,
        createdAt: b.createdAt,
      })),
      handlers: {
        resolveDispatch: async (projectId, messageId, payload) => {
          if (projectId === "__studio_global__") {
            await api.resolveGlobalDispatchDecision(messageId, payload);
          } else {
            await api.resolveDispatchDecision(projectId, messageId, payload);
            studio?.markDecisionResolved?.(projectId, messageId);
          }
          await Promise.allSettled([
            refreshOverview(),
            studio?.refreshRuntimeAndDispatch?.(),
          ]);
        },
        answerWorkItem: async (projectId, itemId, payload) => {
          await api.answerWorkItemDecision(projectId, itemId, payload);
          studio?.bumpWorkItemsVersion?.(projectId);
          await Promise.allSettled([refreshOverview(), refreshOrgInbox()]);
        },
        decideEvolution: async (proposalId, action) => {
          if (action === "approve") {
            await api.approveEvolutionProposal(proposalId);
          } else {
            await api.rejectEvolutionProposal(proposalId);
          }
          await Promise.allSettled([
            refreshOverview(),
            studio?.refreshRuntimeAndDispatch?.(),
          ]);
        },
        actOrgDelivery: async (messageId, action, expectedVersion) => {
          await api.actOnOrgDelivery(messageId, action, expectedVersion);
          await refreshOrgInbox();
        },
        decideMemberProposal: async (projectId, proposalId, decision) => {
          await api.decideOrgMemberProposal(projectId, proposalId, { decision });
          await Promise.allSettled([refreshOrgInbox(), refreshOverview()]);
        },
        decideGate: async (gateId, decision) => {
          await api.decideGate(gateId, { decision });
          await Promise.allSettled([
            studio?.refreshInbox?.(),
            studio?.refreshRuntimeAndDispatch?.(),
          ]);
        },
        openBlocker: (projectId, blockerId, taskId) => {
          const resolvedPid = projectId ?? currentProjectId;
          const matchedBlocker = (inbox.blockers ?? []).find((b) => b.id === blockerId);
          const resolvedTaskId = taskId ?? matchedBlocker?.taskId ?? null;
          if (studio?.openRightDockPane) {
            if (resolvedTaskId) {
              studio.openRightDockPane({
                kind: "dag_task",
                payload: {
                  projectId: resolvedPid,
                  taskId: resolvedTaskId,
                },
                fromRightDock: studio.rightDockOpen,
              });
            } else {
              studio.openRightDockPane({
                kind: "project_overview",
                payload: { projectId: resolvedPid },
                fromRightDock: studio.rightDockOpen,
              });
            }
          } else if (resolvedTaskId) {
            studio?.openTaskInspector?.(resolvedTaskId);
          }
        },
      },
    });
  }, [
    currentProjectId,
    dispatchOverview.pendingDecisions,
    dispatchOverview.pendingEvolutions,
    enterProjectBoard,
    inbox.blockers,
    inbox.gates,
    orgInbox,
    overview?.needsYouWorkItems,
    projects,
    refreshOrgInbox,
    refreshOverview,
    studio,
  ]);

  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIds = usePendingHiddenInboxIds();
  const readInboxIds = useInboxReadIds();
  const inboxCol2 = useInboxCol2Store();
  const suppressedInboxIdSet = useMemo(() => {
    const resolvedIds = inboxCol2.resolvedIds ?? [];
    if (
      snoozedIds.length === 0 &&
      pendingHiddenIds.length === 0 &&
      readInboxIds.length === 0 &&
      resolvedIds.length === 0
    ) {
      return new Set<string>();
    }
    return new Set<string>([
      ...snoozedIds,
      ...pendingHiddenIds,
      ...readInboxIds,
      ...resolvedIds,
    ]);
  }, [inboxCol2.resolvedIds, pendingHiddenIds, readInboxIds, snoozedIds]);

  const combinedHiddenIds = useMemo(() => {
    const resolvedIds = inboxCol2.resolvedIds ?? [];
    if (readInboxIds.length === 0 && resolvedIds.length === 0) {
      return pendingHiddenIds;
    }
    return [...pendingHiddenIds, ...readInboxIds, ...resolvedIds];
  }, [inboxCol2.resolvedIds, pendingHiddenIds, readInboxIds]);

  const suppressedActiveCount = useMemo(() => {
    if (suppressedInboxIdSet.size === 0) return 0;
    return needsYouItems.reduce(
      (count, item) => count + (suppressedInboxIdSet.has(item.id) ? 1 : 0),
      0,
    );
  }, [needsYouItems, suppressedInboxIdSet]);

  const visibleNeedsYouItems = useMemo(
    () =>
      filterVisibleNeedsYouItems(needsYouItems, {
        snoozedIds,
        pendingHiddenIds: combinedHiddenIds,
      }),
    [combinedHiddenIds, needsYouItems, snoozedIds],
  );

  const projectNeedsYouItems = useMemo(
    () =>
      filterProjectNeedsYouItems(needsYouItems, currentProjectId, {
        snoozedIds,
        pendingHiddenIds: combinedHiddenIds,
      }),
    [combinedHiddenIds, currentProjectId, needsYouItems, snoozedIds],
  );

  const extraInboxUnreadCount = useMemo(() => {
    const inboxViewsUnmounted =
      inboxCol2.col2MountCount === 0 && inboxCol2.col3MountCount === 0;
    const rawOrgInbox = orgInbox as
      | (OrgInboxLike & {
          directorDigests?: ReadonlyArray<OrgInboxMessageItem>;
          assignedToMeItems?: ReadonlyArray<WorkItem>;
        })
      | null;
    const fallbackDigests =
      inboxViewsUnmounted && Array.isArray(rawOrgInbox?.directorDigests)
        ? rawOrgInbox.directorDigests
        : [];
    const fallbackAssigned =
      inboxViewsUnmounted && Array.isArray(rawOrgInbox?.assignedToMeItems)
        ? rawOrgInbox.assignedToMeItems
        : [];
    const directorDigests =
      inboxCol2.personalInbox.directorDigests.length > 0
        ? inboxCol2.personalInbox.directorDigests
        : fallbackDigests;
    const assignedToMeItems =
      inboxCol2.personalInbox.assignedToMeItems.length > 0
        ? inboxCol2.personalInbox.assignedToMeItems
        : fallbackAssigned;
    if (
      inboxCol2.recentReports.length === 0 &&
      inboxCol2.runningJobs.length === 0 &&
      directorDigests.length === 0 &&
      assignedToMeItems.length === 0
    ) {
      return 0;
    }
    const extraSections = buildTurnBasedInbox({
      needsYouItems: [],
      boardTasks: inboxCol2.runningJobs,
      assignedToMeItems,
      recentReports: inboxCol2.recentReports,
      directorDigests,
      snoozedIds,
      hiddenPendingIds: combinedHiddenIds,
      readIds: readInboxIds,
    });
    const extraAlerts = extraSections.alerts.filter(
      (a) => a.sourceKind === "failed_task" || a.sourceKind === "waiting_work_item",
    ).length;
    return extraSections.updates.length + extraAlerts;
  }, [
    combinedHiddenIds,
    inboxCol2.col2MountCount,
    inboxCol2.col3MountCount,
    inboxCol2.personalInbox.assignedToMeItems,
    inboxCol2.personalInbox.directorDigests,
    inboxCol2.recentReports,
    inboxCol2.runningJobs,
    orgInbox,
    readInboxIds,
    snoozedIds,
  ]);

  const needsYouCount = useMemo(() => {
    const queueCount = needsYouItems.length;
    const overviewCount = overview?.totals.needsYou ?? 0;
    const baseNeedsYou = Math.max(
      0,
      Math.max(queueCount, overviewCount) - suppressedActiveCount,
    );
    return baseNeedsYou + extraInboxUnreadCount;
  }, [
    extraInboxUnreadCount,
    needsYouItems.length,
    overview?.totals.needsYou,
    suppressedActiveCount,
  ]);

  const projectAttentionById = useMemo(
    () =>
      buildProjectAttentionMap({
        projects,
        needsYouItems,
        suppressedIds: suppressedInboxIdSet,
        overviewProjects: overview?.projects,
        dispatchProjects: dispatchOverview.projects,
      }),
    [dispatchOverview.projects, needsYouItems, overview?.projects, projects, suppressedInboxIdSet],
  );

  const activeTab = studio?.activeTab ?? "global_board";
  const activeDomain = useMemo<ActiveDomainV5>(
    () => deriveActiveDomain(activeTab, projectViewMode, workEntryDomain),
    [activeTab, projectViewMode, workEntryDomain],
  );
  const studioTool = useMemo<StudioToolV5>(
    () => deriveStudioTool(activeTab),
    [activeTab],
  );
  const teamSubView = useMemo<TeamSubViewV5>(() => {
    if (projectViewMode === "skills") return "skills";
    if (teamSubViewState === "project_settings") return "project_settings";
    if (currentProjectId) {
      return teamSectionByProject[currentProjectId] ?? "members";
    }
    return teamSubViewState;
  }, [currentProjectId, projectViewMode, teamSectionByProject, teamSubViewState]);

  const setTeamSubView = useCallback(
    (subView: TeamSubViewV5) => {
      setTeamSubViewState(subView);
      const pid = currentProjectId || projectsRef.current[0]?.id || "";
      if (subView === "skills") {
        if (pid) {
          studio?.openProjectView?.(pid, "skills", { navigationMode: "peer" });
        }
        return;
      }
      if (subView === "project_settings") {
        if (pid) {
          studio?.openProjectView?.(pid, "team", { navigationMode: "peer" });
        }
        return;
      }
      if (pid) {
        setTeamSectionByProject((prev) => ({ ...prev, [pid]: subView }));
        if (projectViewMode !== "team" || activeTab !== "chat") {
          studio?.openProjectView?.(pid, "team", { navigationMode: "peer" });
        }
      }
    },
    [activeTab, currentProjectId, projectViewMode, studio],
  );

  const setStudioTool = useCallback(
    (tool: StudioToolV5) => {
      if (!studio) return;
      const targetTab: StudioTab =
        tool === "overview" ? "global_board" : tool;
      studio.setActiveTab?.(targetTab, { navigationMode: "peer" });
    },
    [studio],
  );

  const selectAllProjectsScope = useCallback(() => {
    setIsAllProjectsScope(true);
    isAllProjectsScopeRef.current = true;
    writeAllProjectsScope(true);
    setGlobalCommTarget({ kind: "global_chat" });
    setAllProjectsBoardSubView("overview");
  }, []);

  const studioKnowledgePath = studio?.selectedKnowledgePath ?? null;
  const studioKnowledgeNonce = studio?.knowledgeNavNonce ?? 0;
  const lastSyncedKnowledgeNonceRef = useRef<number>(studioKnowledgeNonce);
  useEffect(() => {
    if (studioKnowledgeNonce === lastSyncedKnowledgeNonceRef.current) return;
    lastSyncedKnowledgeNonceRef.current = studioKnowledgeNonce;
    if (
      !isAllProjectsScopeRef.current ||
      !studioKnowledgePath ||
      studio?.activeTab !== "chat" ||
      studio?.projectViewMode !== "knowledge"
    ) {
      return;
    }
    const targetPid = currentProjectId || projectsRef.current[0]?.id || "";
    if (targetPid) {
      setGlobalDocTarget({ projectId: targetPid, path: studioKnowledgePath });
      selectDocsWikiPath(targetPid, studioKnowledgePath);
    }
  }, [
    currentProjectId,
    studio?.activeTab,
    studio?.projectViewMode,
    studioKnowledgeNonce,
    studioKnowledgePath,
  ]);

  const selectSingleProjectScope = useCallback(
    (projectId: string) => {
      setIsAllProjectsScope(false);
      isAllProjectsScopeRef.current = false;
      writeAllProjectsScope(false);
      if (!studio || !projectId || projectId === "all") return;
      if (activeDomain === "inbox" || activeDomain === "settings") {
        studio.setSelectedProjectId?.(projectId);
        return;
      }
      if (activeDomain === "studio") {
        enterProjectTasks(projectId, { navigationMode: "peer" });
        return;
      }
      switchProjectPreservingView(projectId);
    },
    [activeDomain, enterProjectTasks, studio, switchProjectPreservingView],
  );

  const setActiveDomain = useCallback(
    (domain: ActiveDomainV5, options?: { projectId?: string }) => {
      if (!studio) return;
      if (domain !== "board") {
        restoreCol2IfAutoCollapsed();
      }
      const targetProjectId =
        options?.projectId || currentProjectId || projectsRef.current[0]?.id || "";
      switch (domain) {
        case "inbox":
          studio.setActiveTab?.("triage", { navigationMode: "peer" });
          return;
        case "comm":
          if (targetProjectId) {
            enterProjectComm(targetProjectId, { navigationMode: "peer" });
          } else {
            studio.setActiveTab?.("global_chat", { navigationMode: "peer" });
          }
          return;
        case "work":
          setWorkEntryDomain("work");
          if (targetProjectId) {
            if (studio.openProjectView) {
              studio.openProjectView(targetProjectId, "overview", {
                navigationMode: "peer",
              });
            } else {
              studio.setSelectedProjectId?.(targetProjectId);
              studio.setProjectViewMode?.("overview");
              studio.setActiveTab?.("chat");
            }
          } else {
            openGlobalOverview("all");
          }
          return;
        case "tasks":
          if (targetProjectId) {
            enterProjectTasks(targetProjectId, { navigationMode: "peer" });
          } else {
            openGlobalOverview("all");
          }
          return;
        case "board":
          if (targetProjectId) {
            enterProjectBoard(targetProjectId, {
              navigationMode: "peer",
              autoCollapseCol2: true,
            });
          } else {
            openGlobalOverview("all");
          }
          return;
        case "docs":
          if (targetProjectId) {
            studio.openProjectView?.(targetProjectId, "knowledge", {
              navigationMode: "peer",
            });
          } else {
            openGlobalOverview("all");
          }
          return;
        case "team":
          if (targetProjectId) {
            const nextView: ProjectViewMode =
              teamSubViewState === "skills" ? "skills" : "team";
            studio.openProjectView?.(targetProjectId, nextView, {
              navigationMode: "peer",
            });
          } else {
            studio.setActiveTab?.("member_templates", { navigationMode: "peer" });
          }
          return;
        case "preview":
          // Strict C1: Preview ONLY switches Col 3 center stage, never opens RightDock
          if (targetProjectId) {
            studio.openProjectView?.(targetProjectId, "preview", {
              navigationMode: "peer",
            });
          }
          return;
        case "studio":
          openGlobalOverview("all");
          return;
        case "settings":
          studio.openSettings?.(studio.settingsSection || "general");
          return;
      }
    },
    [
      currentProjectId,
      enterProjectBoard,
      enterProjectComm,
      enterProjectTasks,
      openGlobalOverview,
      restoreCol2IfAutoCollapsed,
      studio,
      teamSubViewState,
    ],
  );

  const value = useMemo<WorkspaceV3ContextValue>(
    () => ({
      activeDomain,
      setActiveDomain,
      selectedWorkItemId,
      setSelectedWorkItemId,
      selectedWorkDetailSubTab,
      setSelectedWorkDetailSubTab,
      selectedStandaloneReportId,
      setSelectedStandaloneReportId,
      standaloneWorkView,
      setStandaloneWorkView,
      openStandaloneReport,
      openWorkRollup,
      openStandaloneCreativePlan,
      clearWorkDetailAndStandalone,
      docsSegment,
      setDocsSegment,
      teamSubView,
      setTeamSubView,
      studioTool,
      setStudioTool,
      startupPref,
      setStartupPref,
      workspaceMode,
      setWorkspaceMode,
      boardView,
      setBoardView,
      teamSectionByProject,
      getProjectTeamSection,
      setProjectTeamSection,
      commSelection,
      setCommSelection,
      commMemberPrefs,
      updateCommMemberPref,
      globalFilter,
      setGlobalFilter,
      pinnedProjectIds,
      togglePinnedProject,
      overview,
      overviewLoading,
      overviewError,
      refreshOverview,
      orgInbox,
      refreshOrgInbox,
      needsYouItems,
      visibleNeedsYouItems,
      projectNeedsYouItems,
      needsYouCount,
      projectAttentionById,
      commandPaletteOpen,
      setCommandPaletteOpen,
      notificationCenterOpen,
      setNotificationCenterOpen,
      openNotificationCenter,
      switchProjectPreservingView,
      isAllProjectsScope,
      scope,
      selectAllProjectsScope,
      selectSingleProjectScope,
      enterProjectTasks,
      enterProjectBoard,
      enterProjectComm,
      openGlobalOverview,
    }),
    [
      activeDomain,
      setActiveDomain,
      selectedWorkItemId,
      selectedWorkDetailSubTab,
      selectedStandaloneReportId,
      standaloneWorkView,
      openStandaloneReport,
      openWorkRollup,
      openStandaloneCreativePlan,
      clearWorkDetailAndStandalone,
      docsSegment,
      teamSubView,
      setTeamSubView,
      studioTool,
      setStudioTool,
      boardView,
      teamSectionByProject,
      getProjectTeamSection,
      setProjectTeamSection,
      commMemberPrefs,
      commSelection,
      commandPaletteOpen,
      notificationCenterOpen,
      openNotificationCenter,
      switchProjectPreservingView,
      isAllProjectsScope,
      scope,
      selectAllProjectsScope,
      selectSingleProjectScope,
      enterProjectTasks,
      enterProjectBoard,
      enterProjectComm,
      globalFilter,
      needsYouCount,
      needsYouItems,
      visibleNeedsYouItems,
      projectNeedsYouItems,
      projectAttentionById,
      openGlobalOverview,
      orgInbox,
      overview,
      overviewError,
      overviewLoading,
      pinnedProjectIds,
      refreshOrgInbox,
      refreshOverview,
      setBoardView,
      setCommSelection,
      setGlobalFilter,
      setStartupPref,
      setWorkspaceMode,
      startupPref,
      togglePinnedProject,
      updateCommMemberPref,
      workspaceMode,
    ],
  );

  return (
    <WorkspaceV3Context.Provider value={value}>
      {children}
    </WorkspaceV3Context.Provider>
  );
}

export function useWorkspaceV3(): WorkspaceV3ContextValue {
  const ctx = useContext(WorkspaceV3Context);
  if (!ctx) {
    throw new Error("useWorkspaceV3 must be used within WorkspaceV3Provider");
  }
  return ctx;
}

export function useOptionalWorkspaceV3(): WorkspaceV3ContextValue | null {
  return useContext(WorkspaceV3Context);
}
