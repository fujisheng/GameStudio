import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { ChatQuote, Project } from "@gamestudio/protocol";
import { api } from "../api";
import { appendPendingChatQuote } from "../chat-quotes-ui";
import { consumeTopBackOverlay } from "../back-overlay-registry";
import {
  isMobileLandingContext,
  MOBILE_HOME_MIGRATION_KEY,
  resolveInitialStudioTab,
} from "../mobile-navigation";
import {
  createInitialNavigationHistoryState,
  createNavigationSnapshotId,
  formatNavigationLocationLabel,
  getAnyBackTarget,
  getTopbarDrillBackTarget,
  goBackInHistory,
  goForwardInHistory,
  isSameNavigationSnapshot,
  pushNavigationSnapshot,
  type NavigationHistoryState,
  type NavigationLocation,
  type NavigationSnapshot,
} from "../navigation-history";
import type {
  OpenRightDockPaneInput,
  RightDockAction,
  RightDockState,
} from "../right-dock";
import {
  normalizeSettingsSection,
  type SettingsSection,
} from "../settings-catalog";
import { GLOBAL_OUTCOME_KEY } from "../status-signals";
import { selectDocsWikiPath } from "../v3/docs-col2-store";
import { setWorkCol2SelectedItemId, setWorkDetailSubTab } from "../v3/work-col2-store";
import {
  normalizeLegacyProjectViewMode,
  readStartupPreference,
} from "../v3/workspace-state";
import {
  readPersistedSelectedProjectId,
  writePersistedSelectedProjectId,
} from "../workspace-snapshot";
import type {
  ActiveWorkerSessionHeaderContext,
  AuthStatus,
  GovernanceSection,
  LaunchWorkflowModalState,
  MobileSubPane,
  NavigationTrigger,
  PendingCommRouteTarget,
  PendingWorkRouteTarget,
  ProjectViewMode,
  StudioNavigationSlice,
  StudioTab,
  WorkDetailTargetSubTabCompat,
} from "./types";

export interface UseNavigationSliceOptions {
  authStatus: AuthStatus;
  authStatusRef: MutableRefObject<AuthStatus>;
  projectsRef: MutableRefObject<Project[]>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  rightDockRef: MutableRefObject<RightDockState>;
  dispatchRightDock: Dispatch<RightDockAction>;
  openRightDockPane: <TPayload = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TPayload>,
  ) => string;
  closeRightDockTab: (tabId: string) => void;
  setSelectedExecutionPlanId: (planId: string | null) => void;
  markOutcomeKeySeenRef: MutableRefObject<(key: string) => void>;
  scheduleRefreshDispatch: () => void;
  refreshProjectDag: (projectId: string) => Promise<void>;
}

export interface UseNavigationSliceResult {
  slice: StudioNavigationSlice;
  activeTabRef: MutableRefObject<StudioTab>;
  selectedProjectIdRef: MutableRefObject<"all" | string>;
  projectViewModeRef: MutableRefObject<ProjectViewMode>;
  selectedChatTaskIdRef: MutableRefObject<string | null>;
  startupResolvedRef: MutableRefObject<boolean>;
  userNavigatedRef: MutableRefObject<boolean>;
  applySelectedProjectIdOnly: (
    next: "all" | string | ((prev: "all" | string) => "all" | string),
  ) => void;
  setSelectedProjectIdState: Dispatch<SetStateAction<"all" | string>>;
  setActiveTabState: (next: StudioTab | ((prev: StudioTab) => StudioTab)) => void;
  setProjectViewModeState: Dispatch<SetStateAction<ProjectViewMode>>;
  emitWorkRouteTarget: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
  setSelectedTaskReportId: (taskId: string | null) => void;
  setSelectedCreativePlanId: (planId: string | null) => void;
  resetNavigationOnLogout: () => void;
}

export function useNavigationSlice({
  authStatus,
  authStatusRef,
  projectsRef,
  setProjects,
  rightDockRef,
  dispatchRightDock,
  openRightDockPane,
  closeRightDockTab,
  setSelectedExecutionPlanId,
  markOutcomeKeySeenRef,
  scheduleRefreshDispatch,
  refreshProjectDag,
}: UseNavigationSliceOptions): UseNavigationSliceResult {
  const [activeTab, setActiveTabRaw] = useState<StudioTab>(() => {
    const isMobile = isMobileLandingContext();
    try {
      const saved = window.localStorage.getItem("gamestudio_active_tab");
      const startupPref = readStartupPreference();
      const savedProjectId = readPersistedSelectedProjectId();
      const migrated =
        window.localStorage.getItem(MOBILE_HOME_MIGRATION_KEY) === "1";
      const resolved = resolveInitialStudioTab({
        savedTab: saved,
        isMobile,
        mobileHomeMigrated: migrated,
        startupPref,
        hasSavedProject: savedProjectId !== "all",
      });
      if (isMobile && !migrated) {
        window.localStorage.setItem(MOBILE_HOME_MIGRATION_KEY, "1");
        window.localStorage.setItem("gamestudio_active_tab", resolved);
      }
      return resolved;
    } catch {
      return "global_board";
    }
  });
  const rightDockWasOpenBeforeSettingsRef = useRef(false);
  const setActiveTabState = useCallback(
    (next: StudioTab | ((prev: StudioTab) => StudioTab)) => {
      setActiveTabRaw((prev) => {
        const rawResolved = typeof next === "function" ? next(prev) : next;
        const resolved: StudioTab =
          (rawResolved as string) === "discussions" ||
          (rawResolved as string) === "global_discussions"
            ? "global_chat"
            : rawResolved;
        if (prev === "settings" && resolved !== "settings") {
          const shouldRestore = rightDockWasOpenBeforeSettingsRef.current;
          rightDockWasOpenBeforeSettingsRef.current = false;
          if (shouldRestore && rightDockRef.current.tabs.length > 0) {
            queueMicrotask(() => {
              dispatchRightDock({ type: "set_open", open: true });
            });
          }
        }
        if (
          resolved === "global_home" ||
          resolved === "chat" ||
          resolved === "global_board" ||
          resolved === "global_chat" ||
          resolved === "capabilities"
        ) {
          try {
            window.localStorage.setItem("gamestudio_active_tab", resolved);
          } catch {
            // ignore storage errors
          }
        }
        return resolved;
      });
    },
    [dispatchRightDock, rightDockRef],
  );

  const [settingsSection, setSettingsSectionState] =
    useState<SettingsSection>("general");
  const settingsSectionRef = useRef<SettingsSection>("general");
  settingsSectionRef.current = settingsSection;
  const setSettingsSection = useCallback((section: SettingsSection) => {
    const normalized = normalizeSettingsSection(section);
    settingsSectionRef.current = normalized;
    setSettingsSectionState(normalized);
  }, []);
  const [settingsAnchorId, setSettingsAnchorId] = useState<string | null>(null);
  const clearSettingsAnchorId = useCallback(() => setSettingsAnchorId(null), []);

  const [navigationHistory, setNavigationHistory] =
    useState<NavigationHistoryState>(() => createInitialNavigationHistoryState());
  const navigationHistoryRef = useRef<NavigationHistoryState>(navigationHistory);
  navigationHistoryRef.current = navigationHistory;
  const historyCursorRef = useRef(0);
  const historyEpochRef = useRef(
    typeof window !== "undefined" ? Date.now() : 1,
  );
  const historyInitializedRef = useRef(false);
  const expectedPopstateCursorsRef = useRef<number[]>([]);

  const [governanceSection, setGovernanceSectionState] =
    useState<GovernanceSection>("runners");
  const governanceSectionRef = useRef<GovernanceSection>("runners");
  governanceSectionRef.current = governanceSection;
  const setGovernanceSection = useCallback((section: GovernanceSection) => {
    governanceSectionRef.current = section;
    setGovernanceSectionState(section);
  }, []);

  const [focusedWorkerSessionJobId, setFocusedWorkerSessionJobIdState] =
    useState<string | null>(null);
  const focusedWorkerSessionJobIdRef = useRef<string | null>(null);
  focusedWorkerSessionJobIdRef.current = focusedWorkerSessionJobId;
  const [focusedWorkerSessionProjectId, setFocusedWorkerSessionProjectIdState] =
    useState<string | null>(null);
  const focusedWorkerSessionProjectIdRef = useRef<string | null>(null);
  focusedWorkerSessionProjectIdRef.current = focusedWorkerSessionProjectId;
  const setFocusedWorkerSessionJobId = useCallback(
    (jobId: string | null, projectId?: string | null) => {
      focusedWorkerSessionJobIdRef.current = jobId;
      setFocusedWorkerSessionJobIdState(jobId);
      if (jobId === null) {
        focusedWorkerSessionProjectIdRef.current = null;
        setFocusedWorkerSessionProjectIdState(null);
      } else if (projectId !== undefined) {
        focusedWorkerSessionProjectIdRef.current = projectId;
        setFocusedWorkerSessionProjectIdState(projectId);
      }
    },
    [],
  );

  const [workerSessionReturnView, setWorkerSessionReturnViewState] =
    useState<ProjectViewMode | null>(null);
  const workerSessionReturnViewRef = useRef<ProjectViewMode | null>(null);
  workerSessionReturnViewRef.current = workerSessionReturnView;
  const setWorkerSessionReturnView = useCallback(
    (view: ProjectViewMode | null) => {
      workerSessionReturnViewRef.current = view;
      setWorkerSessionReturnViewState(view);
    },
    [],
  );

  const [activeWorkerSessionHeader, setActiveWorkerSessionHeaderState] =
    useState<ActiveWorkerSessionHeaderContext | null>(null);
  const setActiveWorkerSessionHeader = useCallback(
    (next: ActiveWorkerSessionHeaderContext | null) => {
      setActiveWorkerSessionHeaderState((prev) => {
        if (prev === next) return prev;
        if (!prev || !next) return next;
        if (
          prev.projectId === next.projectId &&
          prev.projectName === next.projectName &&
          prev.jobId === next.jobId &&
          prev.taskTitle === next.taskTitle &&
          prev.roleLabel === next.roleLabel &&
          prev.status === next.status &&
          prev.canStop === next.canStop &&
          prev.canRetry === next.canRetry &&
          prev.busyAction === next.busyAction &&
          prev.selectedAssignmentId === next.selectedAssignmentId &&
          prev.actionsRef === next.actionsRef &&
          prev.siblingJobs.length === next.siblingJobs.length &&
          prev.workers.length === next.workers.length &&
          prev.siblingJobs.every(
            (s, i) =>
              s.id === next.siblingJobs[i]?.id &&
              s.status === next.siblingJobs[i]?.status &&
              s.roleLabel === next.siblingJobs[i]?.roleLabel,
          ) &&
          prev.workers.every(
            (w, i) =>
              w.assignmentId === next.workers[i]?.assignmentId &&
              w.status === next.workers[i]?.status,
          )
        ) {
          return prev;
        }
        return next;
      });
    },
    [],
  );

  const clearWorkerSessionFocus = useCallback(() => {
    setFocusedWorkerSessionJobId(null);
    setWorkerSessionReturnView(null);
    setActiveWorkerSessionHeaderState(null);
  }, [setFocusedWorkerSessionJobId, setWorkerSessionReturnView]);

  const [selectedKnowledgePath, setSelectedKnowledgePathState] = useState<
    string | null
  >(null);
  const selectedKnowledgePathRef = useRef<string | null>(null);
  selectedKnowledgePathRef.current = selectedKnowledgePath;
  const setSelectedKnowledgePath = useCallback((path: string | null) => {
    selectedKnowledgePathRef.current = path;
    setSelectedKnowledgePathState(path);
  }, []);
  const [knowledgeMobilePane, setKnowledgeMobilePaneState] =
    useState<MobileSubPane>("list");
  const knowledgeMobilePaneRef = useRef<MobileSubPane>("list");
  knowledgeMobilePaneRef.current = knowledgeMobilePane;
  const setKnowledgeMobilePane = useCallback((pane: MobileSubPane) => {
    knowledgeMobilePaneRef.current = pane;
    setKnowledgeMobilePaneState(pane);
  }, []);
  const [knowledgeNavNonce, setKnowledgeNavNonce] = useState(0);

  const [selectedTaskReportId, setSelectedTaskReportIdState] = useState<
    string | null
  >(null);
  const [selectedCreativePlanId, setSelectedCreativePlanId] = useState<
    string | null
  >(null);
  const [creativeReportsNavNonce, setCreativeReportsNavNonce] = useState(0);
  const selectedTaskReportIdRef = useRef<string | null>(null);
  selectedTaskReportIdRef.current = selectedTaskReportId;
  const setSelectedTaskReportId = useCallback((taskId: string | null) => {
    selectedTaskReportIdRef.current = taskId;
    setSelectedTaskReportIdState(taskId);
  }, []);
  const [reportsMobilePane, setReportsMobilePaneState] =
    useState<MobileSubPane>("list");
  const reportsMobilePaneRef = useRef<MobileSubPane>("list");
  reportsMobilePaneRef.current = reportsMobilePane;
  const setReportsMobilePane = useCallback((pane: MobileSubPane) => {
    reportsMobilePaneRef.current = pane;
    setReportsMobilePaneState(pane);
  }, []);
  const [reportsNavNonce, setReportsNavNonce] = useState(0);

  const [pendingWorkRouteTarget, setPendingWorkRouteTarget] =
    useState<PendingWorkRouteTarget | null>(null);
  const workRouteNonceRef = useRef(0);
  const smartRouteLookupSeqRef = useRef(0);
  const emitWorkRouteTarget = useCallback(
    (target: Omit<PendingWorkRouteTarget, "nonce">) => {
      workRouteNonceRef.current += 1;
      setPendingWorkRouteTarget({ ...target, nonce: workRouteNonceRef.current });
    },
    [],
  );
  const clearPendingWorkRouteTarget = useCallback((nonce?: number) => {
    setPendingWorkRouteTarget((prev) => {
      if (!prev) return prev;
      if (nonce !== undefined && prev.nonce !== nonce) return prev;
      return null;
    });
  }, []);

  const [pendingCommRouteTarget, setPendingCommRouteTarget] =
    useState<PendingCommRouteTarget | null>(null);
  const commRouteNonceRef = useRef(0);
  const emitCommRouteTarget = useCallback(
    (target: Omit<PendingCommRouteTarget, "nonce">) => {
      commRouteNonceRef.current += 1;
      setPendingCommRouteTarget({ ...target, nonce: commRouteNonceRef.current });
    },
    [],
  );
  const clearPendingCommRouteTarget = useCallback((nonce?: number) => {
    setPendingCommRouteTarget((prev) => {
      if (!prev) return prev;
      if (nonce !== undefined && prev.nonce !== nonce) return prev;
      return null;
    });
  }, []);

  const [selectedCapabilityId, setSelectedCapabilityIdState] = useState<
    string | null
  >(null);
  const selectedCapabilityIdRef = useRef<string | null>(null);
  selectedCapabilityIdRef.current = selectedCapabilityId;
  const setSelectedCapabilityId = useCallback((id: string | null) => {
    selectedCapabilityIdRef.current = id;
    setSelectedCapabilityIdState(id);
  }, []);
  const [capabilitiesMobilePane, setCapabilitiesMobilePaneState] =
    useState<MobileSubPane>("list");
  const capabilitiesMobilePaneRef = useRef<MobileSubPane>("list");
  capabilitiesMobilePaneRef.current = capabilitiesMobilePane;
  const setCapabilitiesMobilePane = useCallback((pane: MobileSubPane) => {
    capabilitiesMobilePaneRef.current = pane;
    setCapabilitiesMobilePaneState(pane);
  }, []);
  const [capabilitiesNavNonce, setCapabilitiesNavNonce] = useState(0);

  const [selectedProjectId, setSelectedProjectIdState] = useState<
    "all" | string
  >(() => readPersistedSelectedProjectId());
  const selectedProjectIdRef = useRef<"all" | string>(selectedProjectId);
  selectedProjectIdRef.current = selectedProjectId;
  const applySelectedProjectIdOnly = useCallback(
    (
      next:
        | "all"
        | string
        | ((prev: "all" | string) => "all" | string),
    ) => {
      const prev = selectedProjectIdRef.current;
      const resolved = typeof next === "function" ? next(prev) : next;
      selectedProjectIdRef.current = resolved;
      setSelectedProjectIdState(resolved);
      writePersistedSelectedProjectId(resolved);
      if (resolved !== prev) {
        setKnowledgeMobilePane("list");
        setReportsMobilePane("list");
        setCapabilitiesMobilePane("list");
        if (resolved && resolved !== "all") {
          const nextProj = projectsRef.current.find((p) => p.id === resolved);
          dispatchRightDock({
            type: "reconcile_project_scope",
            projectId: resolved,
            projectName: nextProj?.name ?? null,
          });
        }
      }
    },
    [
      dispatchRightDock,
      projectsRef,
      setCapabilitiesMobilePane,
      setKnowledgeMobilePane,
      setReportsMobilePane,
    ],
  );
  const setSelectedProjectId = useCallback(
    (
      next:
        | "all"
        | string
        | ((prev: "all" | string) => "all" | string),
    ) => {
      const prev = selectedProjectIdRef.current;
      const resolved = typeof next === "function" ? next(prev) : next;
      if (resolved !== prev) {
        clearWorkerSessionFocus();
        applySelectedProjectIdOnly(resolved);
      }
    },
    [applySelectedProjectIdOnly, clearWorkerSessionFocus],
  );

  const [pendingGlobalMentionProjectIds, setPendingGlobalMentionProjectIds] =
    useState<string[]>([]);
  const [queuedChatQuotesByProject, setQueuedChatQuotesByProject] = useState<
    Record<string, ChatQuote[]>
  >({});
  const queuedChatQuotesByProjectRef = useRef<Record<string, ChatQuote[]>>({});
  queuedChatQuotesByProjectRef.current = queuedChatQuotesByProject;
  const [queuedGlobalChatQuotes, setQueuedGlobalChatQuotes] = useState<
    ChatQuote[]
  >([]);
  const queuedGlobalChatQuotesRef = useRef<ChatQuote[]>([]);
  queuedGlobalChatQuotesRef.current = queuedGlobalChatQuotes;

  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);
  const [createProjectModalTab, setCreateProjectModalTab] = useState<
    "idea" | "import"
  >("idea");
  const openCreateProjectModal = useCallback(
    (initialTab: "idea" | "import" = "idea") => {
      setCreateProjectModalTab(initialTab);
      setCreateProjectModalOpen(true);
    },
    [],
  );
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [launchWorkflowModalState, setLaunchWorkflowModalState] =
    useState<LaunchWorkflowModalState>({ open: false });
  const [selectedChatTaskId, setSelectedChatTaskId] = useState<string | null>(
    null,
  );
  const selectedChatTaskIdRef = useRef<string | null>(null);
  selectedChatTaskIdRef.current = selectedChatTaskId;

  const [projectViewMode, setProjectViewModeState] = useState<ProjectViewMode>(
    () => {
      try {
        const saved = window.localStorage.getItem("gamestudio_project_view");
        if (saved) {
          return normalizeLegacyProjectViewMode(saved);
        }
        return isMobileLandingContext() ? "comm" : "board";
      } catch {
        return isMobileLandingContext() ? "comm" : "board";
      }
    },
  );
  const startupResolvedRef = useRef(false);
  const userNavigatedRef = useRef(false);

  const setProjectViewMode = useCallback(
    (mode: ProjectViewMode) => {
      const normalized: ProjectViewMode = mode === "chat" ? "comm" : mode;
      userNavigatedRef.current = true;
      clearWorkerSessionFocus();
      setProjectViewModeState(normalized);
      try {
        window.localStorage.setItem("gamestudio_project_view", normalized);
      } catch {
        // ignore storage errors
      }
    },
    [clearWorkerSessionFocus],
  );

  const activeTabRef = useRef<StudioTab>(activeTab);
  activeTabRef.current = activeTab;
  const projectViewModeRef = useRef<ProjectViewMode>(projectViewMode);
  projectViewModeRef.current = projectViewMode;

  const navigationBackTarget = useMemo<NavigationLocation | null>(
    () => getTopbarDrillBackTarget(navigationHistory),
    [navigationHistory],
  );
  const anyNavigationBackTarget = useMemo<NavigationLocation | null>(
    () => getAnyBackTarget(navigationHistory),
    [navigationHistory],
  );
  const canGoBackNavigation = navigationHistory.backStack.length > 0;
  const canGoForwardNavigation = navigationHistory.forwardStack.length > 0;

  const buildCurrentNavigationSnapshot = useCallback(
    (opts?: {
      trigger?: NavigationTrigger;
      preserveDrawerSnapshot?: boolean;
    }): NavigationSnapshot => {
      const curTab = activeTabRef.current;
      const curProjId = selectedProjectIdRef.current;
      const curViewMode = projectViewModeRef.current;
      const curProject =
        curProjId !== "all"
          ? (projectsRef.current.find((p) => p.id === curProjId) ??
            projectsRef.current[0] ??
            null)
          : (projectsRef.current[0] ?? null);
      const resolvedProjId =
        curTab === "chat" ? (curProject?.id ?? curProjId) : curProjId;
      return {
        id: createNavigationSnapshotId(),
        activeTab: curTab,
        projectId: resolvedProjId,
        projectViewMode: curViewMode,
        focusedWorkerSessionJobId: focusedWorkerSessionJobIdRef.current,
        workerSessionReturnView: workerSessionReturnViewRef.current,
        selectedKnowledgePath: selectedKnowledgePathRef.current,
        knowledgeMobilePane: knowledgeMobilePaneRef.current,
        selectedTaskReportId: selectedTaskReportIdRef.current,
        reportsMobilePane: reportsMobilePaneRef.current,
        selectedCapabilityId: selectedCapabilityIdRef.current,
        capabilitiesMobilePane: capabilitiesMobilePaneRef.current,
        settingsSection: settingsSectionRef.current,
        governanceSection: governanceSectionRef.current,
        drawerSnapshot: null,
        trigger: opts?.trigger ?? "peer",
        label: formatNavigationLocationLabel({
          activeTab: curTab,
          projectName: curProject?.name ?? null,
          projectViewMode: curViewMode,
          focusedWorkerSessionJobId: focusedWorkerSessionJobIdRef.current,
          knowledgeMobilePane: knowledgeMobilePaneRef.current,
          reportsMobilePane: reportsMobilePaneRef.current,
          capabilitiesMobilePane: capabilitiesMobilePaneRef.current,
          selectedKnowledgePath: selectedKnowledgePathRef.current,
          selectedTaskReportId: selectedTaskReportIdRef.current,
        }),
      };
    },
    [projectsRef],
  );

  const applyNavigationSnapshot = useCallback(
    (target: NavigationSnapshot) => {
      if (target.projectId) {
        applySelectedProjectIdOnly(target.projectId);
      }
      setFocusedWorkerSessionJobId(
        target.focusedWorkerSessionJobId ?? null,
        target.focusedWorkerSessionJobId ? (target.projectId ?? null) : null,
      );
      setWorkerSessionReturnView(target.workerSessionReturnView ?? null);
      if (!target.focusedWorkerSessionJobId) {
        setActiveWorkerSessionHeader(null);
      }
      if (target.selectedKnowledgePath !== undefined) {
        setSelectedKnowledgePath(target.selectedKnowledgePath ?? null);
      }
      if (target.knowledgeMobilePane) {
        setKnowledgeMobilePane(target.knowledgeMobilePane);
      }
      if (target.selectedTaskReportId !== undefined) {
        setSelectedTaskReportId(target.selectedTaskReportId ?? null);
      }
      if (target.reportsMobilePane) {
        setReportsMobilePane(target.reportsMobilePane);
      }
      if (target.selectedCapabilityId !== undefined) {
        setSelectedCapabilityId(target.selectedCapabilityId ?? null);
      }
      if (target.capabilitiesMobilePane) {
        setCapabilitiesMobilePane(target.capabilitiesMobilePane);
      }
      if (target.settingsSection) {
        setSettingsSection(target.settingsSection);
      }
      if (target.governanceSection) {
        setGovernanceSection(target.governanceSection as GovernanceSection);
      }

      const normalizedView: ProjectViewMode =
        target.projectViewMode === "chat" ? "comm" : target.projectViewMode;
      setProjectViewModeState(normalizedView);
      try {
        window.localStorage.setItem("gamestudio_project_view", normalizedView);
      } catch {
        // ignore storage errors
      }
      setActiveTabState(target.activeTab);

      if (normalizedView === "knowledge" && target.selectedKnowledgePath) {
        setKnowledgeNavNonce((n) => n + 1);
      }
      if (normalizedView === "reports") {
        setReportsNavNonce((n) => n + 1);
      }
      if (
        normalizedView === "skills" ||
        target.activeTab === "capabilities"
      ) {
        setCapabilitiesNavNonce((n) => n + 1);
      }
    },
    [
      applySelectedProjectIdOnly,
      setActiveTabState,
      setActiveWorkerSessionHeader,
      setCapabilitiesMobilePane,
      setFocusedWorkerSessionJobId,
      setGovernanceSection,
      setKnowledgeMobilePane,
      setReportsMobilePane,
      setSelectedCapabilityId,
      setSelectedKnowledgePath,
      setSelectedTaskReportId,
      setSettingsSection,
      setWorkerSessionReturnView,
    ],
  );

  const recordNavigationBeforeJump = useCallback(
    (
      nextTarget: {
        activeTab: StudioTab;
        projectId?: "all" | string;
        projectViewMode?: ProjectViewMode;
        focusedWorkerSessionJobId?: string | null;
        selectedKnowledgePath?: string | null;
        knowledgeMobilePane?: MobileSubPane;
        selectedTaskReportId?: string | null;
        reportsMobilePane?: MobileSubPane;
        selectedCapabilityId?: string | null;
        capabilitiesMobilePane?: MobileSubPane;
      },
      opts?: {
        navigationMode?: NavigationTrigger;
        preserveDrawerSnapshot?: boolean;
      },
    ) => {
      const currentSnapshot = buildCurrentNavigationSnapshot({
        trigger: opts?.navigationMode ?? "peer",
        preserveDrawerSnapshot: opts?.preserveDrawerSnapshot,
      });
      const resolvedNextProj = nextTarget.projectId ?? currentSnapshot.projectId;
      const resolvedNextView =
        nextTarget.projectViewMode ?? currentSnapshot.projectViewMode;
      if (
        isSameNavigationSnapshot(currentSnapshot, {
          activeTab: nextTarget.activeTab,
          projectId: resolvedNextProj,
          projectViewMode: resolvedNextView,
          focusedWorkerSessionJobId:
            nextTarget.focusedWorkerSessionJobId !== undefined
              ? nextTarget.focusedWorkerSessionJobId
              : null,
          selectedKnowledgePath:
            nextTarget.selectedKnowledgePath !== undefined
              ? nextTarget.selectedKnowledgePath
              : currentSnapshot.selectedKnowledgePath,
          knowledgeMobilePane:
            nextTarget.knowledgeMobilePane !== undefined
              ? nextTarget.knowledgeMobilePane
              : currentSnapshot.knowledgeMobilePane,
          selectedTaskReportId:
            nextTarget.selectedTaskReportId !== undefined
              ? nextTarget.selectedTaskReportId
              : currentSnapshot.selectedTaskReportId,
          reportsMobilePane:
            nextTarget.reportsMobilePane !== undefined
              ? nextTarget.reportsMobilePane
              : currentSnapshot.reportsMobilePane,
          selectedCapabilityId:
            nextTarget.selectedCapabilityId !== undefined
              ? nextTarget.selectedCapabilityId
              : currentSnapshot.selectedCapabilityId,
          capabilitiesMobilePane:
            nextTarget.capabilitiesMobilePane !== undefined
              ? nextTarget.capabilitiesMobilePane
              : currentSnapshot.capabilitiesMobilePane,
        })
      ) {
        return;
      }

      const prevHistory = navigationHistoryRef.current;
      const prevTop = prevHistory.backStack[prevHistory.backStack.length - 1];
      const isNewStep =
        !prevTop || !isSameNavigationSnapshot(prevTop, currentSnapshot);
      const nextHistory = pushNavigationSnapshot(prevHistory, currentSnapshot);
      navigationHistoryRef.current = nextHistory;
      setNavigationHistory(nextHistory);

      if (
        isNewStep &&
        typeof window !== "undefined" &&
        authStatusRef.current === "authenticated"
      ) {
        historyCursorRef.current += 1;
        try {
          window.history.pushState(
            {
              __gsNav: true,
              epoch: historyEpochRef.current,
              cursor: historyCursorRef.current,
            },
            "",
          );
        } catch {
          // ignore restricted history environments
        }
      }
    },
    [authStatusRef, buildCurrentNavigationSnapshot],
  );

  const setActiveTab = useCallback(
    (
      next: StudioTab | ((prev: StudioTab) => StudioTab),
      options?: { navigationMode?: NavigationTrigger },
    ) => {
      const resolved =
        typeof next === "function" ? next(activeTabRef.current) : next;
      userNavigatedRef.current = true;
      const mode = options?.navigationMode ?? "peer";
      recordNavigationBeforeJump(
        { activeTab: resolved },
        { navigationMode: mode },
      );
      clearWorkerSessionFocus();
      if (resolved === "global_chat") {
        markOutcomeKeySeenRef.current(GLOBAL_OUTCOME_KEY);
      }
      setActiveTabState(resolved);
    },
    [
      clearWorkerSessionFocus,
      markOutcomeKeySeenRef,
      recordNavigationBeforeJump,
      setActiveTabState,
    ],
  );

  const clearNavigationBackTarget = useCallback(() => {
    const empty = createInitialNavigationHistoryState();
    navigationHistoryRef.current = empty;
    setNavigationHistory(empty);
  }, []);

  const goBackNavigation = useCallback(
    (options?: { fromPopstate?: boolean }) => {
      const curSnapshot = buildCurrentNavigationSnapshot();
      const { state: nextHistory, target } = goBackInHistory(
        navigationHistoryRef.current,
        curSnapshot,
      );
      if (!target) {
        return;
      }
      navigationHistoryRef.current = nextHistory;
      setNavigationHistory(nextHistory);
      applyNavigationSnapshot(target);

      if (!options?.fromPopstate && typeof window !== "undefined") {
        const st = window.history.state as {
          __gsNav?: boolean;
          epoch?: number;
          cursor?: number;
        } | null;
        if (historyCursorRef.current > 0) {
          const nextCursor = Math.max(0, historyCursorRef.current - 1);
          historyCursorRef.current = nextCursor;
          if (
            st &&
            st.__gsNav &&
            st.epoch === historyEpochRef.current
          ) {
            expectedPopstateCursorsRef.current.push(nextCursor);
            try {
              window.history.back();
            } catch {
              expectedPopstateCursorsRef.current.pop();
            }
          }
        }
      }
    },
    [applyNavigationSnapshot, buildCurrentNavigationSnapshot],
  );

  const goForwardNavigation = useCallback(
    (options?: { fromPopstate?: boolean }) => {
      const curSnapshot = buildCurrentNavigationSnapshot();
      const { state: nextHistory, target } = goForwardInHistory(
        navigationHistoryRef.current,
        curSnapshot,
      );
      if (!target) {
        return;
      }
      navigationHistoryRef.current = nextHistory;
      setNavigationHistory(nextHistory);
      applyNavigationSnapshot(target);

      if (!options?.fromPopstate && typeof window !== "undefined") {
        const st = window.history.state as {
          __gsNav?: boolean;
          epoch?: number;
          cursor?: number;
        } | null;
        const nextCursor = historyCursorRef.current + 1;
        historyCursorRef.current = nextCursor;
        if (st && st.__gsNav && st.epoch === historyEpochRef.current) {
          expectedPopstateCursorsRef.current.push(nextCursor);
          try {
            window.history.forward();
          } catch {
            expectedPopstateCursorsRef.current.pop();
          }
        }
      }
    },
    [applyNavigationSnapshot, buildCurrentNavigationSnapshot],
  );

  const openSettings = useCallback(
    (section?: SettingsSection, anchorId?: string | null) => {
      userNavigatedRef.current = true;
      if (activeTabRef.current !== "settings") {
        rightDockWasOpenBeforeSettingsRef.current = rightDockRef.current.open;
        recordNavigationBeforeJump(
          { activeTab: "settings" },
          { navigationMode: "drill" },
        );
      }
      clearWorkerSessionFocus();
      if (section) {
        setSettingsSection(section);
      }
      setSettingsAnchorId(anchorId ?? null);
      setActiveTabState("settings");
      dispatchRightDock({ type: "set_open", open: false });
    },
    [
      clearWorkerSessionFocus,
      dispatchRightDock,
      recordNavigationBeforeJump,
      rightDockRef,
      setActiveTabState,
      setSettingsSection,
    ],
  );

  const openKnowledgeDoc = useCallback(
    (
      filePath: string,
      projectId?: string,
      options?: { navigationMode?: NavigationTrigger; target?: "center" | "right_dock" },
    ) => {
      const targetPid = projectId ?? selectedProjectIdRef.current;
      if (options?.target === "right_dock") {
        const resolvedPid =
          targetPid && targetPid !== "all"
            ? targetPid
            : (projectsRef.current[0]?.id ?? "");
        const fileName = filePath.split("/").pop() || filePath;
        openRightDockPane({
          kind: "knowledge_doc",
          title: fileName,
          payload: {
            projectId: resolvedPid,
            path: filePath,
            title: fileName,
          },
          fromRightDock: rightDockRef.current.open,
        });
        return;
      }
      recordNavigationBeforeJump(
        {
          activeTab: "chat",
          projectId: targetPid,
          projectViewMode: "knowledge",
          selectedKnowledgePath: filePath,
          knowledgeMobilePane: "reader",
        },
        {
          navigationMode: options?.navigationMode ?? "drill",
        },
      );
      clearWorkerSessionFocus();
      const resolvedCenterPid =
        projectId ??
        (targetPid && targetPid !== "all"
          ? targetPid
          : (projectsRef.current[0]?.id ?? ""));
      if (projectId) {
        applySelectedProjectIdOnly(projectId);
      }
      if (resolvedCenterPid) {
        selectDocsWikiPath(resolvedCenterPid, filePath);
      }
      setSelectedKnowledgePath(filePath);
      setKnowledgeMobilePane("reader");
      setKnowledgeNavNonce((n) => n + 1);
      setProjectViewMode("knowledge");
      setActiveTabState("chat");
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      openRightDockPane,
      projectsRef,
      recordNavigationBeforeJump,
      rightDockRef,
      setActiveTabState,
      setKnowledgeMobilePane,
      setProjectViewMode,
      setSelectedKnowledgePath,
    ],
  );

  const openTaskReport = useCallback(
    (
      taskId: string | null,
      projectId?: string,
      options?: {
        navigationMode?: NavigationTrigger;
        target?: "center" | "right_dock";
        workItemId?: string | null;
        report?: { workItemId?: string | null } | null;
      },
    ) => {
      const targetPid = projectId ?? selectedProjectIdRef.current;
      if (options?.target === "right_dock" && taskId) {
        const resolvedPid =
          targetPid && targetPid !== "all"
            ? targetPid
            : (projectsRef.current[0]?.id ?? null);
        openRightDockPane({
          kind: "task_report",
          payload: {
            projectId: resolvedPid,
            taskId,
          },
          fromRightDock: rightDockRef.current.open,
        });
        return;
      }
      const resolvedPid =
        targetPid && targetPid !== "all"
          ? targetPid
          : (projectsRef.current[0]?.id ?? "");
      recordNavigationBeforeJump(
        {
          activeTab: "chat",
          projectId: targetPid,
          projectViewMode: "board",
          selectedTaskReportId: taskId,
          reportsMobilePane: "reader",
        },
        {
          navigationMode: options?.navigationMode ?? "drill",
        },
      );
      clearWorkerSessionFocus();
      if (projectId) {
        applySelectedProjectIdOnly(projectId);
      }
      if (resolvedPid) {
        markOutcomeKeySeenRef.current(resolvedPid);
      }
      setSelectedCreativePlanId(null);
      setSelectedTaskReportId(taskId);
      setReportsMobilePane("reader");
      setReportsNavNonce((n) => n + 1);
      setProjectViewMode("board");
      setActiveTabState("chat");

      const lookupSeq = ++smartRouteLookupSeqRef.current;
      if (!taskId) {
        if (resolvedPid) {
          setWorkCol2SelectedItemId(resolvedPid, null);
          emitWorkRouteTarget({
            projectId: resolvedPid,
            workItemId: null,
            subTab: null,
            standaloneReportId: null,
            standaloneWorkView: "rollup",
            creativePlanId: null,
          });
        }
        return;
      }
      const knownWorkItemId =
        options?.workItemId ?? options?.report?.workItemId ?? null;
      if (knownWorkItemId && resolvedPid) {
        setWorkCol2SelectedItemId(resolvedPid, knownWorkItemId);
        setWorkDetailSubTab(resolvedPid, knownWorkItemId, "report");
        emitWorkRouteTarget({
          projectId: resolvedPid,
          workItemId: knownWorkItemId,
          subTab: "report",
          standaloneReportId: null,
          standaloneWorkView: null,
          creativePlanId: null,
        });
        return;
      }
      if (resolvedPid) {
        if (typeof api.getProjectTaskReport === "function") {
          void api
            .getProjectTaskReport(resolvedPid, taskId)
            .then((res) => {
              if (smartRouteLookupSeqRef.current !== lookupSeq) return;
              const linkedWorkItemId = res?.report?.workItemId ?? null;
              if (linkedWorkItemId) {
                setWorkCol2SelectedItemId(resolvedPid, linkedWorkItemId);
                setWorkDetailSubTab(resolvedPid, linkedWorkItemId, "report");
                emitWorkRouteTarget({
                  projectId: resolvedPid,
                  workItemId: linkedWorkItemId,
                  subTab: "report",
                  standaloneReportId: null,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              } else {
                setWorkCol2SelectedItemId(resolvedPid, null);
                emitWorkRouteTarget({
                  projectId: resolvedPid,
                  workItemId: null,
                  subTab: null,
                  standaloneReportId: taskId,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              }
            })
            .catch(() => {
              if (smartRouteLookupSeqRef.current !== lookupSeq) return;
              setWorkCol2SelectedItemId(resolvedPid, null);
              emitWorkRouteTarget({
                projectId: resolvedPid,
                workItemId: null,
                subTab: null,
                standaloneReportId: taskId,
                standaloneWorkView: null,
                creativePlanId: null,
              });
            });
          return;
        }
        setWorkCol2SelectedItemId(resolvedPid, null);
        emitWorkRouteTarget({
          projectId: resolvedPid,
          workItemId: null,
          subTab: null,
          standaloneReportId: taskId,
          standaloneWorkView: null,
          creativePlanId: null,
        });
      }
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      emitWorkRouteTarget,
      markOutcomeKeySeenRef,
      openRightDockPane,
      projectsRef,
      recordNavigationBeforeJump,
      rightDockRef,
      setActiveTabState,
      setProjectViewMode,
      setReportsMobilePane,
      setSelectedTaskReportId,
    ],
  );

  const openCreativeReport = useCallback(
    (
      planId: string,
      projectId?: string,
      options?: {
        mode?: "drawer" | "fullpage";
        navigationMode?: NavigationTrigger;
        workItemId?: string | null;
      },
    ) => {
      const cleanPlanId = planId.trim();
      if (!cleanPlanId) return;
      const mode = options?.mode ?? "drawer";
      const targetPid = projectId ?? selectedProjectIdRef.current;
      if (mode === "fullpage") {
        const resolvedPid =
          targetPid && targetPid !== "all"
            ? targetPid
            : (projectsRef.current[0]?.id ?? "");
        recordNavigationBeforeJump(
          {
            activeTab: "chat",
            projectId: targetPid && targetPid !== "all" ? targetPid : undefined,
            projectViewMode: "board",
            selectedTaskReportId: null,
            reportsMobilePane: "reader",
          },
          {
            navigationMode: options?.navigationMode ?? "drill",
          },
        );
        clearWorkerSessionFocus();
        if (projectId) {
          applySelectedProjectIdOnly(projectId);
        }
        setSelectedTaskReportId(null);
        setSelectedCreativePlanId(cleanPlanId);
        setCreativeReportsNavNonce((n) => n + 1);
        setReportsMobilePane("reader");
        setReportsNavNonce((n) => n + 1);
        setProjectViewMode("board");
        setActiveTabState("chat");

        const lookupSeq = ++smartRouteLookupSeqRef.current;
        if (options?.workItemId && resolvedPid) {
          setWorkCol2SelectedItemId(resolvedPid, options.workItemId);
          setWorkDetailSubTab(resolvedPid, options.workItemId, "plan");
          emitWorkRouteTarget({
            projectId: resolvedPid,
            workItemId: options.workItemId,
            subTab: "plan",
            standaloneReportId: null,
            standaloneWorkView: null,
            creativePlanId: cleanPlanId,
          });
          return;
        }
        if (resolvedPid) {
          setWorkCol2SelectedItemId(resolvedPid, null);
          emitWorkRouteTarget({
            projectId: resolvedPid,
            workItemId: null,
            subTab: null,
            standaloneReportId: null,
            standaloneWorkView: "creative_plan",
            creativePlanId: cleanPlanId,
          });
          if (typeof api.listWorkItems === "function") {
            void api
              .listWorkItems(resolvedPid)
              .then((res) => {
                if (smartRouteLookupSeqRef.current !== lookupSeq) return;
                const matched = (res?.items ?? []).find((item) =>
                  item.explorePlanIds?.includes(cleanPlanId),
                );
                if (matched) {
                  setWorkCol2SelectedItemId(resolvedPid, matched.id);
                  setWorkDetailSubTab(resolvedPid, matched.id, "plan");
                  emitWorkRouteTarget({
                    projectId: resolvedPid,
                    workItemId: matched.id,
                    subTab: "plan",
                    standaloneReportId: null,
                    standaloneWorkView: null,
                    creativePlanId: cleanPlanId,
                  });
                }
              })
              .catch(() => undefined);
          }
        }
        return;
      }

      const resolvedPid =
        projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      setSelectedExecutionPlanId(cleanPlanId);
      openRightDockPane({
        kind: "creative_plan",
        singletonKey: `plan:${cleanPlanId}`,
        payload: {
          projectId: resolvedPid,
          planId: cleanPlanId,
        },
      });
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      emitWorkRouteTarget,
      openRightDockPane,
      projectsRef,
      recordNavigationBeforeJump,
      setActiveTabState,
      setProjectViewMode,
      setReportsMobilePane,
      setSelectedExecutionPlanId,
      setSelectedTaskReportId,
    ],
  );

  const enterMobileSubPane = useCallback(
    (view: "knowledge" | "reports" | "capabilities", itemId?: string | null) => {
      const isMobile =
        typeof window !== "undefined" && window.innerWidth < 1024;
      if (view === "knowledge") {
        if (
          isMobile &&
          (knowledgeMobilePaneRef.current === "list" ||
            itemId !== selectedKnowledgePathRef.current)
        ) {
          recordNavigationBeforeJump(
            {
              activeTab: "chat",
              projectViewMode: "knowledge",
              selectedKnowledgePath: itemId ?? selectedKnowledgePathRef.current,
              knowledgeMobilePane: "reader",
            },
            { navigationMode: "drill" },
          );
        }
        if (itemId !== undefined) {
          setSelectedKnowledgePath(itemId);
        }
        if (isMobile) {
          setKnowledgeMobilePane("reader");
        }
        return;
      }

      if (view === "reports") {
        const nextTaskId =
          itemId !== undefined ? itemId : selectedTaskReportIdRef.current;
        if (
          isMobile &&
          (reportsMobilePaneRef.current === "list" ||
            nextTaskId !== selectedTaskReportIdRef.current)
        ) {
          recordNavigationBeforeJump(
            {
              activeTab: "chat",
              projectViewMode: "reports",
              selectedTaskReportId: nextTaskId,
              reportsMobilePane: "reader",
            },
            { navigationMode: "drill" },
          );
        }
        if (itemId !== undefined) {
          setSelectedTaskReportId(itemId);
        }
        if (isMobile) {
          setReportsMobilePane("reader");
        }
        return;
      }

      const nextTab = activeTabRef.current === "capabilities" ? "capabilities" : "chat";
      if (
        isMobile &&
        (capabilitiesMobilePaneRef.current === "list" ||
          itemId !== selectedCapabilityIdRef.current)
      ) {
        recordNavigationBeforeJump(
          {
            activeTab: nextTab,
            projectViewMode:
              nextTab === "chat" ? "skills" : projectViewModeRef.current,
            selectedCapabilityId: itemId ?? selectedCapabilityIdRef.current,
            capabilitiesMobilePane: "reader",
          },
          { navigationMode: "drill" },
        );
      }
      if (itemId !== undefined) {
        setSelectedCapabilityId(itemId);
      }
      if (isMobile) {
        setCapabilitiesMobilePane("reader");
      }
    },
    [
      recordNavigationBeforeJump,
      setCapabilitiesMobilePane,
      setKnowledgeMobilePane,
      setReportsMobilePane,
      setSelectedCapabilityId,
      setSelectedKnowledgePath,
      setSelectedTaskReportId,
    ],
  );

  const exitMobileSubPane = useCallback(
    (view: "knowledge" | "reports" | "capabilities") => {
      const top =
        navigationHistoryRef.current.backStack[
          navigationHistoryRef.current.backStack.length - 1
        ];
      if (view === "knowledge") {
        if (
          top &&
          top.activeTab === "chat" &&
          top.projectViewMode === "knowledge" &&
          top.knowledgeMobilePane === "list"
        ) {
          goBackNavigation();
          return;
        }
        setKnowledgeMobilePane("list");
        return;
      }
      if (view === "reports") {
        if (
          top &&
          top.activeTab === "chat" &&
          top.projectViewMode === "reports" &&
          top.reportsMobilePane === "list"
        ) {
          goBackNavigation();
          return;
        }
        setReportsMobilePane("list");
        return;
      }
      if (
        top &&
        ((top.activeTab === "chat" && top.projectViewMode === "skills") ||
          top.activeTab === "capabilities") &&
        top.capabilitiesMobilePane === "list"
      ) {
        goBackNavigation();
        return;
      }
      setCapabilitiesMobilePane("list");
    },
    [
      goBackNavigation,
      setCapabilitiesMobilePane,
      setKnowledgeMobilePane,
      setReportsMobilePane,
    ],
  );

  const openProjectView = useCallback(
    (
      projectId: string,
      mode: ProjectViewMode,
      options?: { navigationMode?: NavigationTrigger },
    ) => {
      const normalizedMode: ProjectViewMode = mode === "chat" ? "comm" : mode;
      const navMode = options?.navigationMode ?? "peer";
      recordNavigationBeforeJump(
        { activeTab: "chat", projectId, projectViewMode: normalizedMode },
        { navigationMode: navMode },
      );
      userNavigatedRef.current = true;
      clearWorkerSessionFocus();
      if (
        normalizedMode === "overview" ||
        normalizedMode === "comm" ||
        normalizedMode === "board" ||
        normalizedMode === "reports"
      ) {
        markOutcomeKeySeenRef.current(projectId);
      }
      applySelectedProjectIdOnly(projectId);
      if (normalizedMode === "knowledge") {
        setKnowledgeMobilePane("list");
      } else if (normalizedMode === "reports") {
        setReportsMobilePane("list");
      } else if (normalizedMode === "skills") {
        setCapabilitiesMobilePane("list");
      }
      setProjectViewMode(normalizedMode);
      setActiveTabState("chat");
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      markOutcomeKeySeenRef,
      recordNavigationBeforeJump,
      setActiveTabState,
      setCapabilitiesMobilePane,
      setKnowledgeMobilePane,
      setProjectViewMode,
      setReportsMobilePane,
    ],
  );

  const switchProjectPreservingView = useCallback(
    (projectId: string, options?: { navigationMode?: NavigationTrigger }) => {
      const curView = projectViewModeRef.current;
      const preserved: ProjectViewMode =
        curView === "chat" || curView === "comm"
          ? "comm"
          : curView === "reports" ||
              curView === "knowledge" ||
              curView === "team" ||
              curView === "skills" ||
              curView === "preview" ||
              curView === "board" ||
              curView === "overview"
            ? curView
            : "overview";
      setSelectedKnowledgePath(null);
      setSelectedTaskReportId(null);
      setSelectedCreativePlanId(null);
      setSelectedCapabilityId(null);
      openProjectView(projectId, preserved, {
        navigationMode: options?.navigationMode ?? "peer",
      });
    },
    [
      openProjectView,
      setSelectedCapabilityId,
      setSelectedKnowledgePath,
      setSelectedTaskReportId,
    ],
  );

  const navigateGovernance = useCallback(
    (section: GovernanceSection) => {
      setGovernanceSection(section);
      setActiveTab("nodes");
    },
    [setActiveTab, setGovernanceSection],
  );

  const openTaskChat = useCallback(
    (taskId: string) => {
      setSelectedChatTaskId(taskId);
      setActiveTab("chats");
    },
    [setActiveTab],
  );

  const openGameStudio = useCallback(
    (projectId: string, _discussionId?: string) => {
      setSelectedProjectId(projectId);
      setActiveTab("studio");
      void refreshProjectDag(projectId).catch(() => undefined);
    },
    [refreshProjectDag, setActiveTab, setSelectedProjectId],
  );

  const openGlobalChatWithProjects = useCallback(
    (projectIds: string[]) => {
      setPendingGlobalMentionProjectIds(
        Array.from(new Set(projectIds.filter(Boolean))),
      );
      recordNavigationBeforeJump(
        { activeTab: "global_chat" },
        { navigationMode: "drill" },
      );
      clearWorkerSessionFocus();
      markOutcomeKeySeenRef.current(GLOBAL_OUTCOME_KEY);
      setActiveTabState("global_chat");
    },
    [
      clearWorkerSessionFocus,
      markOutcomeKeySeenRef,
      recordNavigationBeforeJump,
      setActiveTabState,
    ],
  );

  const openProjectChat = useCallback(
    (projectId: string, options?: { navigationMode?: NavigationTrigger }) => {
      if (projectId && !projectsRef.current.some((p) => p.id === projectId)) {
        void api
          .listProjects()
          .then((projRes) => {
            if (Array.isArray(projRes?.projects)) {
              projectsRef.current = projRes.projects;
              setProjects(projRes.projects);
            }
          })
          .catch(() => undefined);
        scheduleRefreshDispatch();
      }
      userNavigatedRef.current = true;
      recordNavigationBeforeJump(
        {
          activeTab: "chat",
          projectId,
          projectViewMode: "comm",
        },
        { navigationMode: options?.navigationMode ?? "peer" },
      );
      clearWorkerSessionFocus();
      markOutcomeKeySeenRef.current(projectId);
      applySelectedProjectIdOnly(projectId);
      setProjectViewMode("comm");
      setActiveTabState("chat");
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      markOutcomeKeySeenRef,
      projectsRef,
      recordNavigationBeforeJump,
      scheduleRefreshDispatch,
      setActiveTabState,
      setProjectViewMode,
      setProjects,
    ],
  );

  const openWorkItem = useCallback(
    (
      projectId: string,
      itemId: string,
      options?: {
        subTab?: WorkDetailTargetSubTabCompat;
        navigationMode?: NavigationTrigger;
      },
    ) => {
      if (!projectId || !itemId) return;
      const subTab = options?.subTab ?? "overview";
      recordNavigationBeforeJump(
        {
          activeTab: "chat",
          projectId,
          projectViewMode: "board",
        },
        { navigationMode: options?.navigationMode ?? "drill" },
      );
      clearWorkerSessionFocus();
      applySelectedProjectIdOnly(projectId);
      setWorkCol2SelectedItemId(projectId, itemId);
      setWorkDetailSubTab(projectId, itemId, subTab);
      setProjectViewMode("board");
      setActiveTabState("chat");
      emitWorkRouteTarget({
        projectId,
        workItemId: itemId,
        subTab,
        standaloneReportId: null,
        standaloneWorkView: null,
        creativePlanId: null,
      });
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      emitWorkRouteTarget,
      recordNavigationBeforeJump,
      setActiveTabState,
      setProjectViewMode,
    ],
  );

  const openOriginThread = useCallback(
    (
      projectId: string,
      threadId: string,
      options?: {
        messageId?: string | null;
        ownerMemberId?: string | null;
        navigationMode?: NavigationTrigger;
      },
    ) => {
      if (!projectId || !threadId) return;
      clearWorkerSessionFocus();
      emitCommRouteTarget({
        projectId,
        threadId,
        messageId: options?.messageId ?? null,
        ownerMemberId: options?.ownerMemberId ?? null,
      });
      if (projectId === "__studio_global__") {
        recordNavigationBeforeJump(
          {
            activeTab: "global_chat",
            projectId: "all",
            projectViewMode: "comm",
          },
          { navigationMode: options?.navigationMode ?? "drill" },
        );
        setActiveTabState("global_chat");
        return;
      }
      recordNavigationBeforeJump(
        {
          activeTab: "chat",
          projectId,
          projectViewMode: "comm",
        },
        { navigationMode: options?.navigationMode ?? "drill" },
      );
      applySelectedProjectIdOnly(projectId);
      setProjectViewMode("comm");
      setActiveTabState("chat");
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      emitCommRouteTarget,
      recordNavigationBeforeJump,
      setActiveTabState,
      setProjectViewMode,
    ],
  );

  const stageQuoteToProjectChat = useCallback(
    (
      projectId: string,
      quote: ChatQuote,
      options?: { navigateToChat?: boolean },
    ) => {
      if (!projectId) return;
      const curList = queuedChatQuotesByProjectRef.current[projectId] ?? [];
      const nextList = appendPendingChatQuote(curList, quote);
      queuedChatQuotesByProjectRef.current = {
        ...queuedChatQuotesByProjectRef.current,
        [projectId]: nextList,
      };
      setQueuedChatQuotesByProject((prev) => ({
        ...prev,
        [projectId]: appendPendingChatQuote(prev[projectId] ?? [], quote),
      }));
      if (options?.navigateToChat !== false) {
        const alreadyOnProjectChat =
          activeTabRef.current === "chat" &&
          selectedProjectIdRef.current === projectId &&
          (projectViewModeRef.current === "comm" ||
            projectViewModeRef.current === "chat");
        if (!alreadyOnProjectChat) {
          openProjectChat(projectId, { navigationMode: "drill" });
        }
      }
    },
    [openProjectChat],
  );

  const consumeQueuedProjectChatQuotes = useCallback(
    (projectId: string): ChatQuote[] => {
      if (!projectId) return [];
      const items = queuedChatQuotesByProjectRef.current[projectId] ?? [];
      if (items.length === 0) return [];
      const nextMap = { ...queuedChatQuotesByProjectRef.current };
      delete nextMap[projectId];
      queuedChatQuotesByProjectRef.current = nextMap;
      setQueuedChatQuotesByProject((prev) => {
        if (!(projectId in prev)) return prev;
        const copy = { ...prev };
        delete copy[projectId];
        return copy;
      });
      return items;
    },
    [],
  );

  const stageQuoteToGlobalChat = useCallback(
    (quote: ChatQuote, options?: { navigateToChat?: boolean }) => {
      const nextList = appendPendingChatQuote(
        queuedGlobalChatQuotesRef.current,
        quote,
      );
      queuedGlobalChatQuotesRef.current = nextList;
      setQueuedGlobalChatQuotes((prev) => appendPendingChatQuote(prev, quote));
      if (
        options?.navigateToChat !== false &&
        activeTabRef.current !== "global_chat"
      ) {
        recordNavigationBeforeJump(
          { activeTab: "global_chat" },
          { navigationMode: "drill" },
        );
        clearWorkerSessionFocus();
        markOutcomeKeySeenRef.current(GLOBAL_OUTCOME_KEY);
        setActiveTabState("global_chat");
      }
    },
    [
      clearWorkerSessionFocus,
      markOutcomeKeySeenRef,
      recordNavigationBeforeJump,
      setActiveTabState,
    ],
  );

  const consumeQueuedGlobalChatQuotes = useCallback((): ChatQuote[] => {
    const items = queuedGlobalChatQuotesRef.current;
    if (items.length === 0) return [];
    queuedGlobalChatQuotesRef.current = [];
    setQueuedGlobalChatQuotes([]);
    return items;
  }, []);

  const openWorkerLiveSession = useCallback(
    (
      jobId: string,
      options?: {
        projectId?: string;
        returnView?: ProjectViewMode;
        replace?: boolean;
        navigationMode?: NavigationTrigger;
        target?: "right_dock" | "center";
      },
    ) => {
      const targetProj =
        options?.projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      if (options?.target !== "center") {
        openRightDockPane({
          kind: "worker_session",
          singletonKey: `worker:${jobId}`,
          payload: {
            projectId: targetProj,
            jobId,
          },
        });
        return;
      }
      const nextReturn = options?.returnView ?? projectViewModeRef.current;
      if (!options?.replace && !focusedWorkerSessionJobIdRef.current) {
        recordNavigationBeforeJump(
          {
            activeTab: "chat",
            projectId: targetProj ?? selectedProjectIdRef.current,
            projectViewMode: nextReturn,
            focusedWorkerSessionJobId: jobId,
          },
          {
            navigationMode: options?.navigationMode ?? "drill",
            preserveDrawerSnapshot: true,
          },
        );
      }
      const promotedTabs = rightDockRef.current.tabs.filter(
        (t) =>
          t.kind === "worker_session" &&
          (t.payload as { jobId?: string } | null)?.jobId === jobId,
      );
      for (const tab of promotedTabs) {
        closeRightDockTab(tab.id);
      }
      if (options?.projectId) {
        applySelectedProjectIdOnly(options.projectId);
      }
      setWorkerSessionReturnView(nextReturn);
      setFocusedWorkerSessionJobId(jobId, targetProj);
      setActiveTabState("chat");
    },
    [
      applySelectedProjectIdOnly,
      closeRightDockTab,
      openRightDockPane,
      projectsRef,
      recordNavigationBeforeJump,
      rightDockRef,
      setActiveTabState,
      setFocusedWorkerSessionJobId,
      setWorkerSessionReturnView,
    ],
  );

  const closeWorkerLiveSession = useCallback(() => {
    const backTop =
      navigationHistoryRef.current.backStack[
        navigationHistoryRef.current.backStack.length - 1
      ];
    if (
      backTop &&
      backTop.trigger === "drill" &&
      !backTop.focusedWorkerSessionJobId
    ) {
      goBackNavigation();
      return;
    }
    const restoreView = workerSessionReturnViewRef.current;
    clearWorkerSessionFocus();
    if (restoreView) {
      setProjectViewModeState(restoreView);
      try {
        window.localStorage.setItem("gamestudio_project_view", restoreView);
      } catch {
        // ignore storage errors
      }
    }
  }, [clearWorkerSessionFocus, goBackNavigation]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (authStatus !== "authenticated") {
      historyInitializedRef.current = false;
      return;
    }
    if (!historyInitializedRef.current) {
      historyInitializedRef.current = true;
      historyCursorRef.current = 0;
      try {
        window.history.replaceState(
          {
            __gsNav: true,
            epoch: historyEpochRef.current,
            cursor: 0,
          },
          "",
          window.location.pathname +
            window.location.search +
            window.location.hash,
        );
      } catch {
        // ignore restricted history environments
      }
    }
    const handlePopstate = (event: PopStateEvent) => {
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (consumeTopBackOverlay()) {
        try {
          window.history.pushState(
            {
              __gsNav: true,
              epoch: historyEpochRef.current,
              cursor: historyCursorRef.current,
            },
            "",
          );
        } catch {
          // ignore
        }
        return;
      }
      const st = event.state as {
        __gsNav?: boolean;
        epoch?: number;
        cursor?: number;
      } | null;
      if (
        st &&
        st.__gsNav &&
        st.epoch === historyEpochRef.current &&
        typeof st.cursor === "number"
      ) {
        if (expectedPopstateCursorsRef.current[0] === st.cursor) {
          expectedPopstateCursorsRef.current.shift();
          return;
        }
        if (st.cursor === historyCursorRef.current) {
          return;
        }
        if (st.cursor < historyCursorRef.current) {
          const steps = Math.min(historyCursorRef.current - st.cursor, 30);
          historyCursorRef.current = st.cursor;
          for (let i = 0; i < steps; i += 1) {
            goBackNavigation({ fromPopstate: true });
          }
          return;
        }
        if (st.cursor > historyCursorRef.current) {
          const steps = Math.min(st.cursor - historyCursorRef.current, 30);
          historyCursorRef.current = st.cursor;
          for (let i = 0; i < steps; i += 1) {
            goForwardNavigation({ fromPopstate: true });
          }
          return;
        }
      } else if (navigationHistoryRef.current.backStack.length > 0) {
        historyCursorRef.current = Math.max(0, historyCursorRef.current - 1);
        goBackNavigation({ fromPopstate: true });
      }
    };
    window.addEventListener("popstate", handlePopstate);
    return () => {
      window.removeEventListener("popstate", handlePopstate);
    };
  }, [authStatus, authStatusRef, goBackNavigation, goForwardNavigation]);

  const resetNavigationOnLogout = useCallback(() => {
    selectedProjectIdRef.current = "all";
    setSelectedProjectId("all");
    setActiveTabState(isMobileLandingContext() ? "global_home" : "chat");
    clearNavigationBackTarget();
    setSelectedKnowledgePath(null);
    setSelectedTaskReportId(null);
    setSelectedCapabilityId(null);
    setKnowledgeMobilePane("list");
    setReportsMobilePane("list");
    setCapabilitiesMobilePane("list");
    setCreateProjectModalOpen(false);
    setAccountModalOpen(false);
    setLaunchWorkflowModalState({ open: false });
    setSelectedChatTaskId(null);
    clearWorkerSessionFocus();
    historyCursorRef.current = 0;
    historyInitializedRef.current = false;
    expectedPopstateCursorsRef.current = [];
    try {
      window.localStorage.removeItem("gamestudio_active_tab");
    } catch {
      // ignore storage errors
    }
  }, [
    clearNavigationBackTarget,
    clearWorkerSessionFocus,
    setActiveTabState,
    setCapabilitiesMobilePane,
    setKnowledgeMobilePane,
    setReportsMobilePane,
    setSelectedCapabilityId,
    setSelectedKnowledgePath,
    setSelectedProjectId,
    setSelectedTaskReportId,
  ]);

  const slice = useMemo<StudioNavigationSlice>(
    () => ({
      activeTab,
      setActiveTab,
      governanceSection,
      setGovernanceSection,
      navigateGovernance,
      selectedProjectId,
      setSelectedProjectId,
      projectViewMode,
      setProjectViewMode,
      settingsSection,
      setSettingsSection,
      settingsAnchorId,
      clearSettingsAnchorId,
      openSettings,
      navigationBackTarget,
      anyNavigationBackTarget,
      canGoBackNavigation,
      canGoForwardNavigation,
      goBackNavigation,
      goForwardNavigation,
      clearNavigationBackTarget,
      createProjectModalOpen,
      setCreateProjectModalOpen,
      createProjectModalTab,
      setCreateProjectModalTab,
      openCreateProjectModal,
      accountModalOpen,
      setAccountModalOpen,
      launchWorkflowModalState,
      setLaunchWorkflowModalState,
      selectedChatTaskId,
      setSelectedChatTaskId,
      openTaskChat,
      openGameStudio,
      openGlobalChatWithProjects,
      pendingGlobalMentionProjectIds,
      setPendingGlobalMentionProjectIds,
      queuedChatQuotesByProject,
      stageQuoteToProjectChat,
      consumeQueuedProjectChatQuotes,
      queuedGlobalChatQuotes,
      stageQuoteToGlobalChat,
      consumeQueuedGlobalChatQuotes,
      selectedKnowledgePath,
      setSelectedKnowledgePath,
      knowledgeMobilePane,
      setKnowledgeMobilePane,
      knowledgeNavNonce,
      openKnowledgeDoc,
      selectedTaskReportId,
      setSelectedTaskReportId,
      selectedCreativePlanId,
      setSelectedCreativePlanId,
      creativeReportsNavNonce,
      openCreativeReport,
      reportsMobilePane,
      setReportsMobilePane,
      reportsNavNonce,
      openTaskReport,
      pendingWorkRouteTarget,
      clearPendingWorkRouteTarget,
      pendingCommRouteTarget,
      clearPendingCommRouteTarget,
      openOriginThread,
      openWorkItem,
      selectedCapabilityId,
      setSelectedCapabilityId,
      capabilitiesMobilePane,
      setCapabilitiesMobilePane,
      capabilitiesNavNonce,
      enterMobileSubPane,
      exitMobileSubPane,
      openProjectView,
      switchProjectPreservingView,
      openProjectChat,
      focusedWorkerSessionJobId,
      focusedWorkerSessionProjectId,
      workerSessionReturnView,
      activeWorkerSessionHeader,
      setActiveWorkerSessionHeader,
      openWorkerLiveSession,
      closeWorkerLiveSession,
    }),
    [
      activeTab,
      setActiveTab,
      governanceSection,
      setGovernanceSection,
      navigateGovernance,
      selectedProjectId,
      setSelectedProjectId,
      projectViewMode,
      setProjectViewMode,
      settingsSection,
      setSettingsSection,
      settingsAnchorId,
      clearSettingsAnchorId,
      openSettings,
      navigationBackTarget,
      anyNavigationBackTarget,
      canGoBackNavigation,
      canGoForwardNavigation,
      goBackNavigation,
      goForwardNavigation,
      clearNavigationBackTarget,
      createProjectModalOpen,
      createProjectModalTab,
      openCreateProjectModal,
      accountModalOpen,
      launchWorkflowModalState,
      selectedChatTaskId,
      openTaskChat,
      openGameStudio,
      openGlobalChatWithProjects,
      pendingGlobalMentionProjectIds,
      queuedChatQuotesByProject,
      stageQuoteToProjectChat,
      consumeQueuedProjectChatQuotes,
      queuedGlobalChatQuotes,
      stageQuoteToGlobalChat,
      consumeQueuedGlobalChatQuotes,
      selectedKnowledgePath,
      setSelectedKnowledgePath,
      knowledgeMobilePane,
      setKnowledgeMobilePane,
      knowledgeNavNonce,
      openKnowledgeDoc,
      selectedTaskReportId,
      setSelectedTaskReportId,
      selectedCreativePlanId,
      creativeReportsNavNonce,
      openCreativeReport,
      reportsMobilePane,
      setReportsMobilePane,
      reportsNavNonce,
      openTaskReport,
      pendingWorkRouteTarget,
      clearPendingWorkRouteTarget,
      pendingCommRouteTarget,
      clearPendingCommRouteTarget,
      openOriginThread,
      openWorkItem,
      selectedCapabilityId,
      setSelectedCapabilityId,
      capabilitiesMobilePane,
      setCapabilitiesMobilePane,
      capabilitiesNavNonce,
      enterMobileSubPane,
      exitMobileSubPane,
      openProjectView,
      switchProjectPreservingView,
      openProjectChat,
      focusedWorkerSessionJobId,
      focusedWorkerSessionProjectId,
      workerSessionReturnView,
      activeWorkerSessionHeader,
      setActiveWorkerSessionHeader,
      openWorkerLiveSession,
      closeWorkerLiveSession,
    ],
  );

  return {
    slice,
    activeTabRef,
    selectedProjectIdRef,
    projectViewModeRef,
    selectedChatTaskIdRef,
    startupResolvedRef,
    userNavigatedRef,
    applySelectedProjectIdOnly,
    setSelectedProjectIdState,
    setActiveTabState,
    setProjectViewModeState,
    emitWorkRouteTarget,
    setSelectedTaskReportId,
    setSelectedCreativePlanId,
    resetNavigationOnLogout,
  };
}
