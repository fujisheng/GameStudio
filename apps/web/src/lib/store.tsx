import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Project, User } from "@gamestudio/protocol";
import type { DispatchOverview } from "./api";
import {
  createDefaultBuiltinPluginRecords,
  defaultStudioToolPluginRegistry,
  resolvePluginIdForRightDockTab,
  setPluginUtilityBadge,
} from "./plugins";
import { useInvalidationSnapshot } from "./query/invalidation-bus";
import { RightDockActionsContext } from "./right-dock";
import {
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalDesktopServerUrl,
  setAppSessionToken,
} from "./runtime";
import { clearWorkspaceSnapshots } from "./workspace-snapshot";
import {
  StudioAuthContext,
  StudioConnectionContext,
  StudioContext,
  StudioDataCachesContext,
  StudioNavigationContext,
  StudioRightDockContext,
  StudioThemeLayoutContext,
  useOptionalStudio,
  useOptionalStudioAuth,
  useOptionalStudioConnection,
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
  useOptionalStudioRightDock,
  useOptionalStudioThemeLayout,
  useStudio,
  useStudioAuth,
  useStudioConnection,
  useStudioDataCaches,
  useStudioNavigation,
  useStudioRightDock,
  useStudioThemeLayout,
} from "./stores/contexts";
import {
  DEFAULT_ORG_FEATURE_FLAGS,
  EMPTY_DISCUSSION_DELTAS,
  EMPTY_DISCUSSION_VERSIONS,
  EMPTY_DISCUSSIONS,
  type AuthStatus,
  type LocalDesktopBootState,
  type StudioAuthSlice,
  type StudioConnectionSlice,
  type StudioContextValue,
  type StudioDataCachesSlice,
  type StudioNavigationSlice,
  type StudioRightDockSlice,
  type StudioThemeLayoutSlice,
  type SyncStatus,
} from "./stores/types";
import { useAuthSlice } from "./stores/use-auth-slice";
import { useConnectionSlice } from "./stores/use-connection-slice";
import { useDataCachesSlice } from "./stores/use-data-caches-slice";
import { useNavigationSlice } from "./stores/use-navigation-slice";
import { useRightDockSlice } from "./stores/use-right-dock-slice";
import { useThemeLayoutSlice } from "./stores/use-theme-layout-slice";
import type { ExecutionDrawerTab } from "./execution-drawer-state";
import type { SettingsSection } from "./settings-catalog";

export {
  clampCol2Width,
  clampCol4Width,
  clampLeftSidebarWidth,
  clampRightPanelWidth,
  type Col1Mode,
  DEFAULT_COL2_WIDTH,
  DEFAULT_COL4_WIDTH,
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  DEFAULT_SPATIAL_LAYOUT_V5,
  DESKTOP_FIXED_CHROME_WIDTH,
  DESKTOP_PROJECT_RAIL_WIDTH,
  DESKTOP_UTILITY_RAIL_WIDTH,
  LEFT_SIDEBAR_WIDTH_STORAGE_KEY,
  MAX_COL2_WIDTH,
  MAX_LEFT_SIDEBAR_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_COL2_WIDTH,
  MIN_COL4_WIDTH,
  MIN_COL4_WIN_FRAMELESS_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  MIN_MAIN_CANVAS_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIN_FRAMELESS_WIDTH,
  type ResolvedSpatialLayoutV5,
  resolveEffectivePanelWidths,
  resolveSpatialLayoutV5,
  RIGHT_PANEL_WIDTH_STORAGE_KEY,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
  type SpatialLayoutStateV5,
} from "./panel-layout";

export { createDefaultBuiltinPluginRecords };
export type { ExecutionDrawerTab, SettingsSection };
export type {
  ActiveBotTurnSnapshot,
  ActiveWorkerSessionHeaderActions,
  ActiveWorkerSessionHeaderContext,
  AuthStatus,
  BotTurnStreamEvent,
  DiscussionDeltaEntry,
  GovernanceSection,
  LaunchWorkflowModalState,
  LiveWorkerActivitySnapshot,
  LocalDesktopBootState,
  MobileSubPane,
  NavigationLocationSummary,
  NavigationTrigger,
  OrgFeatureFlagsCompat,
  PendingWorkRouteTarget,
  ProjectDagState,
  ProjectViewMode,
  SendShortcutMode,
  StudioAuthSlice,
  StudioConnectionSlice,
  StudioContextValue,
  StudioDataCachesSlice,
  StudioNavigationSlice,
  StudioRightDockSlice,
  StudioTab,
  StudioTheme,
  StudioThemeLayoutSlice,
  SyncStatus,
  TranscriptDeltaEntry,
} from "./stores/types";
export {
  StudioAuthContext,
  StudioConnectionContext,
  StudioContext,
  StudioDataCachesContext,
  StudioNavigationContext,
  StudioRightDockContext,
  StudioThemeLayoutContext,
  useOptionalStudio,
  useOptionalStudioAuth,
  useOptionalStudioConnection,
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
  useOptionalStudioRightDock,
  useOptionalStudioThemeLayout,
  useStudio,
  useStudioAuth,
  useStudioConnection,
  useStudioDataCaches,
  useStudioNavigation,
  useStudioRightDock,
  useStudioThemeLayout,
};

const NOOP = () => {};
const NOOP_ASYNC = async () => {};

function StudioLegacyFacadeProvider({
  authSlice,
  connectionSlice,
  themeLayoutSlice,
  navigationSlice,
  dataCachesSlice,
  rightDockSlice,
  children,
}: {
  authSlice: StudioAuthSlice;
  connectionSlice: StudioConnectionSlice;
  themeLayoutSlice: StudioThemeLayoutSlice;
  navigationSlice: StudioNavigationSlice;
  dataCachesSlice: StudioDataCachesSlice;
  rightDockSlice: StudioRightDockSlice;
  children: ReactNode;
}) {
  const invalidation = useInvalidationSnapshot();
  const { setActiveTab } = navigationSlice;
  const openDiscussion = useCallback(
    (_discussionId: string) => {
      setActiveTab("global_chat");
    },
    [setActiveTab],
  );

  const value = useMemo<StudioContextValue>(
    () => ({
      ...authSlice,
      ...connectionSlice,
      ...themeLayoutSlice,
      ...navigationSlice,
      ...dataCachesSlice,
      ...rightDockSlice,
      orgFeatureFlags: DEFAULT_ORG_FEATURE_FLAGS,
      refreshOrgFeatureFlags: NOOP_ASYNC,
      workItemsVersionByProject: invalidation.workItemsVersionByProject,
      orgMembersVersionByProject: invalidation.orgMembersVersionByProject,
      orgMessagesVersionByProject: invalidation.orgMessagesVersionByProject,
      orgTurnsVersionByProject: invalidation.orgTurnsVersionByProject,
      orgInboxVersion: invalidation.orgInboxVersion,
      dispatchVersionByProject: invalidation.dispatchVersionByProject,
      globalBoardVersion: invalidation.globalBoardVersion,
      globalDispatchVersion: invalidation.globalDispatchVersion,
      taskDetailsVersion: invalidation.taskDetailsVersion,
      taskVersionById: invalidation.taskVersionById,
      discussions: EMPTY_DISCUSSIONS,
      discussionDeltasById: EMPTY_DISCUSSION_DELTAS,
      discussionVersionById: EMPTY_DISCUSSION_VERSIONS,
      selectedDiscussionId: null,
      setSelectedDiscussionId: NOOP,
      refreshDiscussions: NOOP_ASYNC,
      openDiscussion,
      clearDiscussionDeltas: NOOP,
    }),
    [
      authSlice,
      connectionSlice,
      themeLayoutSlice,
      navigationSlice,
      dataCachesSlice,
      rightDockSlice,
      invalidation,
      openDiscussion,
    ],
  );

  return (
    <StudioContext.Provider value={value}>{children}</StudioContext.Provider>
  );
}

/**
 * Root state provider composed from 6 isolated domain slices + unified invalidation bus.
 * Fine-grained slice hooks avoid re-rendering unrelated subtrees on theme/WS/invalidation updates,
 * while StudioLegacyFacadeProvider preserves 100% compatibility for useStudio()/useOptionalStudio().
 */
export function StudioProvider({ children }: { children: ReactNode }) {
  // Shared root identity / sync primitives bridging slice boundaries cleanly
  const [authStatus, setAuthStatusState] = useState<AuthStatus>("loading");
  const authStatusRef = useRef<AuthStatus>(authStatus);
  authStatusRef.current = authStatus;
  const setAuthStatus = useCallback((next: AuthStatus) => {
    authStatusRef.current = next;
    setAuthStatusState(next);
  }, []);

  const [user, setUser] = useState<User | null>(null);
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const [producerMemberId, setProducerMemberId] = useState<string | null>(null);
  const producerMemberIdRef = useRef<string | null>(producerMemberId);
  producerMemberIdRef.current = producerMemberId;
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [isLocalDesktopAutoSession, setIsLocalDesktopAutoSessionState] =
    useState(false);
  const isLocalDesktopAutoSessionRef = useRef(isLocalDesktopAutoSession);
  isLocalDesktopAutoSessionRef.current = isLocalDesktopAutoSession;
  const setIsLocalDesktopAutoSession = useCallback((next: boolean) => {
    isLocalDesktopAutoSessionRef.current = next;
    setIsLocalDesktopAutoSessionState(next);
  }, []);
  const [localDesktopBootState, setLocalDesktopBootStateState] =
    useState<LocalDesktopBootState>({ status: "idle" });
  const localDesktopBootStateRef = useRef<LocalDesktopBootState>(
    localDesktopBootState,
  );
  localDesktopBootStateRef.current = localDesktopBootState;
  const setLocalDesktopBootState = useCallback(
    (next: LocalDesktopBootState) => {
      localDesktopBootStateRef.current = next;
      setLocalDesktopBootStateState(next);
    },
    [],
  );
  const trySilentLocalDesktopReauthRef = useRef<
    () => Promise<"recovered" | "transient_unreachable" | "fallback">
  >(async () => "fallback");

  const [syncStatus, setSyncStatusState] = useState<SyncStatus>("idle");
  const syncStatusRef = useRef<SyncStatus>(syncStatus);
  syncStatusRef.current = syncStatus;
  const setSyncStatus = useCallback((next: SyncStatus) => {
    syncStatusRef.current = next;
    setSyncStatusState(next);
  }, []);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const projectsRef = useRef<Project[]>(projects);
  projectsRef.current = projects;
  const [dispatchOverview, setDispatchOverview] = useState<DispatchOverview>({
    projects: [],
    pendingDecisions: [],
  });
  const dispatchOverviewRef = useRef<DispatchOverview>(dispatchOverview);
  dispatchOverviewRef.current = dispatchOverview;

  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryAttemptRef = useRef(0);
  const markOutcomeKeySeenRef = useRef<(key: string) => void>(() => {});
  const scheduleRefreshDispatchRef = useRef<() => void>(() => {});
  const refreshProjectDagRef = useRef<(projectId: string) => Promise<void>>(
    async () => {},
  );
  const clearConnectionTimersRef = useRef<() => void>(() => {});
  const resetConnectionOnUnauthorizedRef = useRef<() => void>(() => {});
  const resetDataCachesOnUnauthorizedRef = useRef<() => void>(() => {});
  const selectedProjectIdProxyRef = useRef<"all" | string>("all");
  const selectedChatTaskIdProxyRef = useRef<string | null>(null);
  const activeInspectorTaskIdProxyRef = useRef<string | null>(null);
  const startupResolvedProxyRef = useRef(false);
  const userNavigatedProxyRef = useRef(false);

  const stableScheduleRefreshDispatch = useCallback(() => {
    scheduleRefreshDispatchRef.current();
  }, []);
  const stableRefreshProjectDag = useCallback((projectId: string) => {
    return refreshProjectDagRef.current(projectId);
  }, []);

  const performUnauthorizedLogout = useCallback(
    (notice?: string) => {
      setAppSessionToken(null);
      clearWorkspaceSnapshots();
      clearConnectionTimersRef.current();
      resetConnectionOnUnauthorizedRef.current();
      resetDataCachesOnUnauthorizedRef.current();
      startupResolvedProxyRef.current = false;
      userNavigatedProxyRef.current = false;
      userRef.current = null;
      setUser(null);
      setProducerMemberId(null);
      setIsLocalDesktopAutoSession(false);
      setLocalDesktopBootState({ status: "idle" });
      setAuthStatus("unauthenticated");
      setSyncStatus("idle");
      setSyncError(null);
      if (notice) {
        setAuthNotice(notice);
      }
    },
    [
      setAuthStatus,
      setIsLocalDesktopAutoSession,
      setLocalDesktopBootState,
      setSyncStatus,
    ],
  );

  const handleUnauthorizedSession = useCallback(
    (notice?: string) => {
      if (
        isElectronRuntime() &&
        isLocalDesktopServerUrl() &&
        !isLocalAutoAuthPausedForSwitch()
      ) {
        void trySilentLocalDesktopReauthRef.current().then((outcome) => {
          if (outcome === "fallback") {
            performUnauthorizedLogout(notice);
          }
        });
        return;
      }
      performUnauthorizedLogout(notice);
    },
    [performUnauthorizedLogout],
  );

  const studioPluginsRef = useRef(createDefaultBuiltinPluginRecords());
  const rightDockResult = useRightDockSlice({
    selectedProjectIdRef: selectedProjectIdProxyRef,
    projectsRef,
    studioPluginsRef,
  });
  activeInspectorTaskIdProxyRef.current =
    rightDockResult.activeInspectorTaskIdRef.current;

  const themeLayoutSlice = useThemeLayoutSlice({
    authStatus,
    rightDockOpen: rightDockResult.rightDockOpen,
  });

  const navigationResult = useNavigationSlice({
    authStatus,
    authStatusRef,
    projectsRef,
    setProjects,
    rightDockRef: rightDockResult.rightDockRef,
    dispatchRightDock: rightDockResult.dispatchRightDock,
    openRightDockPane: rightDockResult.slice.openRightDockPane,
    closeRightDockTab: rightDockResult.slice.closeRightDockTab,
    setSelectedExecutionPlanId: rightDockResult.slice.setSelectedExecutionPlanId,
    markOutcomeKeySeenRef,
    scheduleRefreshDispatch: stableScheduleRefreshDispatch,
    refreshProjectDag: stableRefreshProjectDag,
  });
  selectedProjectIdProxyRef.current = navigationResult.selectedProjectIdRef.current;
  selectedChatTaskIdProxyRef.current =
    navigationResult.selectedChatTaskIdRef.current;
  startupResolvedProxyRef.current = navigationResult.startupResolvedRef.current;
  userNavigatedProxyRef.current = navigationResult.userNavigatedRef.current;

  const dataCachesResult = useDataCachesSlice({
    authStatus,
    user,
    userRef,
    producerMemberIdRef,
    activeTab: navigationResult.slice.activeTab,
    projectViewMode: navigationResult.slice.projectViewMode,
    selectedProjectId: navigationResult.slice.selectedProjectId,
    selectedProjectIdRef: navigationResult.selectedProjectIdRef,
    selectedChatTaskIdRef: navigationResult.selectedChatTaskIdRef,
    activeInspectorTaskIdRef: rightDockResult.activeInspectorTaskIdRef,
    startupResolvedRef: navigationResult.startupResolvedRef,
    userNavigatedRef: navigationResult.userNavigatedRef,
    setSelectedProjectIdState: navigationResult.setSelectedProjectIdState,
    setActiveTabState: navigationResult.setActiveTabState,
    setProjectViewModeState: navigationResult.setProjectViewModeState,
    emitWorkRouteTarget: navigationResult.emitWorkRouteTarget,
    setSelectedTaskReportId: navigationResult.setSelectedTaskReportId,
    setSelectedCreativePlanId: navigationResult.setSelectedCreativePlanId,
    setSyncStatus,
    setSyncError,
    setLastSyncedAt,
    autoRetryTimerRef,
    autoRetryAttemptRef,
    handleUnauthorizedSession,
    projects,
    setProjects,
    projectsRef,
    dispatchOverview,
    setDispatchOverview,
    dispatchOverviewRef,
    markOutcomeKeySeenRef,
  });
  studioPluginsRef.current = dataCachesResult.studioPlugins;
  scheduleRefreshDispatchRef.current = dataCachesResult.scheduleRefreshDispatch;
  refreshProjectDagRef.current = dataCachesResult.slice.refreshProjectDag;
  resetDataCachesOnUnauthorizedRef.current =
    dataCachesResult.resetDataCachesOnUnauthorized;

  // Close dock tabs and clear utility badges immediately when owning plugin is disabled/uninstalled
  const liveStudioPlugins = dataCachesResult.studioPlugins;
  const liveRightDockTabs = rightDockResult.slice.rightDockTabs;
  const dispatchRightDockRef = rightDockResult.dispatchRightDock;
  useEffect(() => {
    if (liveStudioPlugins.length === 0) return;
    for (const rec of liveStudioPlugins) {
      if (!rec.installed || !rec.enabled) {
        setPluginUtilityBadge(rec.manifest.id, null);
      }
    }
    if (liveRightDockTabs.length === 0) return;
    for (const tab of liveRightDockTabs) {
      const pluginId = resolvePluginIdForRightDockTab(
        defaultStudioToolPluginRegistry,
        tab,
      );
      if (!pluginId) continue;
      const rec = liveStudioPlugins.find((p) => p.manifest.id === pluginId);
      if (rec && (!rec.installed || !rec.enabled)) {
        dispatchRightDockRef({ type: "close_tab", tabId: tab.id });
      }
    }
  }, [dispatchRightDockRef, liveRightDockTabs, liveStudioPlugins]);

  const connectionResult = useConnectionSlice({
    authStatus,
    authStatusRef,
    userRef,
    producerMemberIdRef,
    projectsRef,
    setProjects,
    setUser,
    setProducerMemberId,
    setCurrentMemberId,
    setAuthStatus,
    setIsLocalDesktopAutoSession,
    handleUnauthorizedSession,
    dispatchOverview,
    inbox: dataCachesResult.inbox,
    syncStatus,
    setSyncStatus,
    syncStatusRef,
    syncError,
    setSyncError,
    lastSyncedAt,
    setLastSyncedAt,
    autoRetryTimerRef,
    autoRetryAttemptRef,
    inboxTimerRef: dataCachesResult.inboxTimerRef,
    chatsTimerRef: dataCachesResult.chatsTimerRef,
    dispatchTimerRef: dataCachesResult.dispatchTimerRef,
    dagTimersRef: dataCachesResult.dagTimersRef,
    dagCacheKeysRef: dataCachesResult.dagCacheKeysRef,
    chatsDirtyRef: dataCachesResult.chatsDirtyRef,
    prevDecisionCountRef: dataCachesResult.prevDecisionCountRef,
    setDagByProject: dataCachesResult.setDagByProject,
    setChats: dataCachesResult.setChats,
    setLocks: dataCachesResult.setLocks,
    setRunners: dataCachesResult.setRunners,
    setTranscriptDeltasByRun: dataCachesResult.setTranscriptDeltasByRun,
    setSettledRunIds: dataCachesResult.setSettledRunIds,
    setUnreadOrgMentions: dataCachesResult.setUnreadOrgMentions,
    scheduleRefreshChats: dataCachesResult.scheduleRefreshChats,
    scheduleRefreshInbox: dataCachesResult.scheduleRefreshInbox,
    scheduleRefreshDag: dataCachesResult.scheduleRefreshDag,
    scheduleRefreshDispatch: dataCachesResult.scheduleRefreshDispatch,
    refreshAll: dataCachesResult.slice.refreshAll,
    refreshWorkflows: dataCachesResult.slice.refreshWorkflows,
    refreshRuntimeAndDispatch: dataCachesResult.slice.refreshRuntimeAndDispatch,
    bumpActiveProjectViews: dataCachesResult.bumpActiveProjectViews,
    clearConnectionTimersRef,
  });
  resetConnectionOnUnauthorizedRef.current =
    connectionResult.resetConnectionOnUnauthorized;

  const authSlice = useAuthSlice({
    authStatus,
    setAuthStatus,
    authStatusRef,
    user,
    setUser,
    userRef,
    producerMemberId,
    setProducerMemberId,
    producerMemberIdRef,
    currentMemberId,
    setCurrentMemberId,
    authNotice,
    setAuthNotice,
    isLocalDesktopAutoSession,
    setIsLocalDesktopAutoSession,
    localDesktopBootState,
    localDesktopBootStateRef,
    setLocalDesktopBootState,
    localServerRecoveredSeq: connectionResult.slice.localServerRecoveredSeq,
    performUnauthorizedLogout,
    trySilentLocalDesktopReauthRef,
    handleUnauthorizedSession,
    projectsRef,
    setProjects,
    dispatchOverviewRef,
    setDispatchOverview,
    selectedProjectIdRef: navigationResult.selectedProjectIdRef,
    setSelectedProjectId: navigationResult.slice.setSelectedProjectId,
    setSyncStatus,
    setSyncError,
    setLastSyncedAt,
    wsClientRef: connectionResult.wsClientRef,
    desktopServerErrorRef: connectionResult.desktopServerErrorRef,
    desktopServerLogPathRef: connectionResult.desktopServerLogPathRef,
    desktopStaleServerRef: connectionResult.desktopStaleServerRef,
    setDesktopServerStatusNotice: connectionResult.setDesktopServerStatusNotice,
    setDesktopServerError: connectionResult.setDesktopServerError,
    setDesktopServerLogPath: connectionResult.setDesktopServerLogPath,
    setDesktopLaunchLogPath: connectionResult.setDesktopLaunchLogPath,
    setDesktopStaleServer: connectionResult.setDesktopStaleServer,
    setDesktopServerCorsBlocked: connectionResult.setDesktopServerCorsBlocked,
    setConnectionChannel: connectionResult.setConnectionChannel,
    maybeWakeDesktopLocalServer: connectionResult.maybeWakeDesktopLocalServer,
    wakeDesktopLocalServerDetailed:
      connectionResult.wakeDesktopLocalServerDetailed,
    scheduleSyncAutoRetry: connectionResult.scheduleSyncAutoRetry,
    syncStatusRef,
    refreshAll: dataCachesResult.slice.refreshAll,
    refreshLanDiscoveryStatus: connectionResult.refreshLanDiscoveryStatus,
    refreshOnboarding: dataCachesResult.slice.refreshOnboarding,
    resetNavigationOnLogout: navigationResult.resetNavigationOnLogout,
    resetDataCachesOnLogout: dataCachesResult.resetDataCachesOnLogout,
    resetConnectionOnLogout: connectionResult.resetConnectionOnLogout,
    resetRightDock: rightDockResult.resetRightDock,
  });

  return (
    <StudioAuthContext.Provider value={authSlice}>
      <StudioConnectionContext.Provider value={connectionResult.slice}>
        <StudioThemeLayoutContext.Provider value={themeLayoutSlice}>
          <StudioNavigationContext.Provider value={navigationResult.slice}>
            <StudioDataCachesContext.Provider value={dataCachesResult.slice}>
              <StudioRightDockContext.Provider value={rightDockResult.slice}>
                <RightDockActionsContext.Provider
                  value={rightDockResult.rightDockActionsValue}
                >
                  <StudioLegacyFacadeProvider
                    authSlice={authSlice}
                    connectionSlice={connectionResult.slice}
                    themeLayoutSlice={themeLayoutSlice}
                    navigationSlice={navigationResult.slice}
                    dataCachesSlice={dataCachesResult.slice}
                    rightDockSlice={rightDockResult.slice}
                  >
                    {children}
                  </StudioLegacyFacadeProvider>
                </RightDockActionsContext.Provider>
              </StudioRightDockContext.Provider>
            </StudioDataCachesContext.Provider>
          </StudioNavigationContext.Provider>
        </StudioThemeLayoutContext.Provider>
      </StudioConnectionContext.Provider>
    </StudioAuthContext.Provider>
  );
}
