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
  StudioOverview,
  StudioOverviewFilter,
} from "@gamestudio/protocol";
import { api, type DispatchOverview } from "../api";
import { fetchStudioOverview } from "../api-v3/overview";
import { StudioContext } from "../store";
import {
  buildNeedsYouQueue,
  buildProjectAttentionMap,
  type NeedsYouItem,
  type OrgInboxLike,
  type ProjectAttentionSummary,
} from "./needs-you";
import {
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "./inbox-sections";
import {
  deriveWorkspaceMode,
  readBoardLastSubview,
  readBoardView,
  readCommPrefs,
  readCommSelection,
  readGlobalFilter,
  readPinnedProjectIds,
  readStartupPreference,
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
  type StartupPreference,
  type WorkspaceMode,
} from "./workspace-state";

export type TeamSectionTab =
  | "members"
  | "org_graph"
  | "proposals"
  | "costs"
  | "automations"
  | "channels";

export interface WorkspaceV3ContextValue {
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
  needsYouCount: number;
  projectAttentionById: Record<string, ProjectAttentionSummary>;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  notificationCenterOpen: boolean;
  setNotificationCenterOpen: (open: boolean) => void;
  openNotificationCenter: () => void;
  switchProjectPreservingView: (projectId: string) => void;
  enterProjectBoard: (
    projectId: string,
    options?: { navigationMode?: "peer" | "drill"; view?: BoardView; itemId?: string | null },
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
    if (!currentProjectId) return "overview";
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

  const enterProjectBoard = useCallback(
    (
      projectId: string,
      options?: { navigationMode?: "peer" | "drill"; view?: BoardView; itemId?: string | null },
    ) => {
      if (!studio) return;
      if (options?.view) {
        writeBoardView(projectId, options.view);
        setBoardViewByProject((prev) => ({ ...prev, [projectId]: options.view! }));
      }
      if (studio.openProjectView) {
        studio.openProjectView(projectId, "overview", {
          navigationMode: options?.navigationMode ?? "drill",
        });
      } else {
        studio.setSelectedProjectId?.(projectId);
        studio.setProjectViewMode?.("overview");
        studio.setActiveTab?.("chat");
      }
    },
    [studio],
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
        title: ev.title,
        summary: ev.rationaleMd,
        rationale: ev.rationaleMd,
        createdAt: ev.createdAt,
      })),
      gates: (inbox.gates ?? []).map((g) => ({
        id: g.id,
        projectId: g.projectId ?? null,
        projectName: g.projectName ?? null,
        taskTitle: g.taskTitle ?? null,
        summary: g.title,
        createdAt: g.createdAt,
      })),
      blockers: (inbox.blockers ?? []).map((b) => ({
        id: b.id,
        projectId: b.projectId ?? null,
        projectName: b.projectName ?? null,
        taskTitle: b.taskTitle,
        reason: b.detailMd || b.title || "任务已阻塞",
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
        openBlocker: (projectId, blockerId) => {
          if (studio?.openRightDockPane) {
            if (blockerId) {
              studio.openRightDockPane({
                kind: "work_item",
                payload: {
                  projectId: projectId ?? currentProjectId,
                  itemId: blockerId,
                },
                fromRightDock: studio.rightDockOpen,
              });
            } else {
              studio.openRightDockPane({
                kind: "project_overview",
                payload: { projectId: projectId ?? currentProjectId },
                fromRightDock: studio.rightDockOpen,
              });
            }
          } else if (blockerId) {
            studio?.openTaskInspector?.(blockerId);
          }
        },
      },
    });
  }, [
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
  const suppressedInboxIdSet = useMemo(() => {
    if (snoozedIds.length === 0 && pendingHiddenIds.length === 0) return new Set<string>();
    return new Set<string>([...snoozedIds, ...pendingHiddenIds]);
  }, [pendingHiddenIds, snoozedIds]);

  const suppressedActiveCount = useMemo(() => {
    if (suppressedInboxIdSet.size === 0) return 0;
    return needsYouItems.reduce(
      (count, item) => count + (suppressedInboxIdSet.has(item.id) ? 1 : 0),
      0,
    );
  }, [needsYouItems, suppressedInboxIdSet]);

  const needsYouCount = useMemo(() => {
    const queueCount = needsYouItems.length;
    const overviewCount = overview?.totals.needsYou ?? 0;
    return Math.max(0, Math.max(queueCount, overviewCount) - suppressedActiveCount);
  }, [needsYouItems.length, overview?.totals.needsYou, suppressedActiveCount]);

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

  const value = useMemo<WorkspaceV3ContextValue>(
    () => ({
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
      needsYouCount,
      projectAttentionById,
      commandPaletteOpen,
      setCommandPaletteOpen,
      notificationCenterOpen,
      setNotificationCenterOpen,
      openNotificationCenter,
      switchProjectPreservingView,
      enterProjectBoard,
      enterProjectComm,
      openGlobalOverview,
    }),
    [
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
      enterProjectBoard,
      enterProjectComm,
      globalFilter,
      needsYouCount,
      needsYouItems,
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
