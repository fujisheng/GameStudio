import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StudioIcon } from "./icons";
import { api } from "../lib/api";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
} from "../lib/back-overlay-registry";
import {
  formatMobileConnectionLabel,
  resolveMobileBackAction,
  resolveMobileRootTab,
  type MobileRootTab,
} from "../lib/mobile-navigation";
import {
  bootstrapDesktopRuntime,
  getRelayAccessToken,
  isCapacitorRuntime,
  isConnectedToLocalDesktopServer,
  isElectronRuntime,
  isLocalLoopbackServerUrl,
  isDesktopRuntime,
  isMacDesktopPlatform,
  isWindowsElectronRuntime,
  isNativeAppRuntime,
  minimizeOrExitMobileApp,
  subscribeCapacitorBackButton,
  subscribeMobileKeyboard,
  triggerHapticFeedback,
  type GsDesktopBridge,
} from "../lib/runtime";
import { syncElectronBrowserBridge } from "../lib/plugins/browser/electron-bridge";
import { compareSemver, isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import {
  formatBackShortcut,
  matchesBrowserShortcut,
  matchesCol1ToggleShortcut,
  matchesCol2ToggleShortcut,
  matchesRightDockShortcut,
  matchesSettingsShortcut,
} from "../lib/platform-shortcuts";
import {
  handleRightDockEscape,
} from "../lib/right-dock";
import {
  ensureBuiltinRightDockPanesRegistered,
  HeaderUtilityClusterProvider,
  RightDockHost,
  RightDockUtilityCluster,
} from "./right-dock";
import { SETTINGS_SECTION_LABELS } from "../lib/settings-catalog";
import {
  useStudio,
  type ProjectViewMode,
  type StudioTab,
} from "../lib/store";
import {
  evaluateFrontendFreshness,
  getClientWebBuildId,
  isQaUpdateToastSuppressed,
} from "../lib/web-build";
import { LanPairingApprovalToast } from "./LanPairingApprovalToast";
import { NativeUpdateToast } from "./NativeUpdateToast";
import { WorkerSessionBreadcrumb } from "./WorkerSessionBreadcrumb";
import { resolveWorkerBreadcrumbTarget } from "../lib/worker-session-breadcrumb";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import { requestBoardCreateWorkItem } from "../lib/v3/use-project-overview-data";
import {
  markNotificationRead,
  mergeNotificationEntries,
  useNotificationsStore,
} from "../lib/v3/notifications";
import {
  registerNativeNotificationTapHandler,
  syncNativeNotifications,
  useNativeNotificationsEnabled,
  type NativeNotificationTapPayload,
} from "../lib/v3/native-notifications";
import { ConnectionBanner } from "./v3/shell/ConnectionBanner";
import { IconActionButton } from "./ui/IconActionButton";
import { ToastStackPortal } from "./ui/Toast";

const CommandPalette = lazy(() =>
  import("./v3/overlays/CommandPalette").then((m) => ({
    default: m.CommandPalette,
  })),
);
const NotificationCenter = lazy(() =>
  import("./v3/overlays/NotificationCenter").then((m) => ({
    default: m.NotificationCenter,
  })),
);
const StaleServerRecoveryDialog = lazy(() =>
  import("./v3/overlays/StaleServerRecoveryDialog").then((m) => ({
    default: m.StaleServerRecoveryDialog,
  })),
);
import {
  MobileShellHeader,
  MobileShellOverlays,
  MobileTabBar,
} from "./v3/shell/MobileShell";
import { AppShellCard } from "./v3/shell/AppShellCard";
import { PrimaryIconRail } from "./v3/shell/PrimaryIconRail";
import {
  Col2DomainHost,
  Col2RestoreFallbackMarker,
  Col2RestoreSlotProvider,
  Col2RestoreTrigger,
  resolveRailDomain,
  setAllProjectsBoardSubView,
  setAllProjectsCommSubView,
  setAllProjectsTeamSubView,
  useAllProjectsSubView,
  type GlobalTeamSubView,
} from "./v3/shell/Col2DomainHost";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "./v3/shell/ProjectSwitcherPopover";
import { WorkspaceOutlet } from "./v3/shell/WorkspaceOutlet";

const LazyCreateGroupModal = lazy(() =>
  import("./v3/comm/CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);

ensureBuiltinRightDockPanesRegistered();
import { lazyWithRetry } from "../lib/lazy-with-retry";

const importBoardView = () =>
  import("./BoardView").then((m) => ({ default: m.BoardView }));
const importQuickTriageView = () =>
  import("./QuickTriageView").then((m) => ({ default: m.QuickTriageView }));
const importStudioSettingsView = () =>
  import("./StudioSettingsView").then((m) => ({
    default: m.StudioSettingsView,
  }));

const ProjectDispatcherChatView = lazyWithRetry(() =>
  import("./ProjectDispatcherChatView").then((m) => ({
    default: m.ProjectDispatcherChatView,
  })),
);
const AddMemberModal = lazyWithRetry(() =>
  import("./team/AddMemberModal").then((m) => ({
    default: m.AddMemberModal,
  })),
);
const AccountSecurityModal = lazyWithRetry(() =>
  import("./AccountSecurityModal").then((m) => ({
    default: m.AccountSecurityModal,
  })),
);
const BoardView = lazyWithRetry(importBoardView);
const ProjectBoardHome = lazyWithRetry(() =>
  import("./v3/board/ProjectBoardHome").then((m) => ({
    default: m.ProjectBoardHome,
  })),
);
const CommunicationHome = lazyWithRetry(() =>
  import("./v3/comm/CommunicationHome").then((m) => ({
    default: m.CommunicationHome,
  })),
);
const GlobalOverviewView = lazyWithRetry(() =>
  import("./v3/global/GlobalOverviewView").then((m) => ({
    default: m.GlobalOverviewView,
  })),
);
const MobileMePage = lazyWithRetry(() =>
  import("./v3/mobile/MobileMePage").then((m) => ({ default: m.MobileMePage })),
);
const MobileNeedsYouPage = lazyWithRetry(() =>
  import("./v3/mobile/MobileNeedsYouPage").then((m) => ({
    default: m.MobileNeedsYouPage,
  })),
);
const MobileStudioPagesList = lazyWithRetry(() =>
  import("./v3/mobile/MobileStudioPagesList").then((m) => ({
    default: m.MobileStudioPagesList,
  })),
);
const CreateProjectModal = lazyWithRetry(() =>
  import("./CreateProjectModal").then((m) => ({
    default: m.CreateProjectModal,
  })),
);
const DashboardView = lazyWithRetry(() =>
  import("./DashboardView").then((m) => ({ default: m.DashboardView })),
);
const InboxView = lazyWithRetry(() =>
  import("./InboxView").then((m) => ({ default: m.InboxView })),
);
const StudioGlobalDispatcherChatView = lazyWithRetry(() =>
  import("./StudioGlobalDispatcherChatView").then((m) => ({
    default: m.StudioGlobalDispatcherChatView,
  })),
);
const CapabilitiesView = lazyWithRetry(() =>
  import("./CapabilitiesView").then((m) => ({ default: m.CapabilitiesView })),
);
const MemberTemplatesView = lazyWithRetry(() =>
  import("./team/MemberTemplatesView").then((m) => ({ default: m.MemberTemplatesView })),
);
const ChatsView = lazyWithRetry(() =>
  import("./ChatsView").then((m) => ({ default: m.ChatsView })),
);
const DiscussionsView = lazyWithRetry(() =>
  import("./DiscussionsView").then((m) => ({ default: m.DiscussionsView })),
);
const GameCreatorStudioView = lazyWithRetry(() =>
  import("./GameCreatorStudioView").then((m) => ({
    default: m.GameCreatorStudioView,
  })),
);
const NodesAndGovernanceView = lazyWithRetry(() =>
  import("./NodesAndGovernanceView").then((m) => ({
    default: m.NodesAndGovernanceView,
  })),
);
const QuickTriageView = lazyWithRetry(importQuickTriageView);
const StudioSettingsView = lazyWithRetry(importStudioSettingsView);
const UsersRbacView = lazyWithRetry(() =>
  import("./UsersRbacView").then((m) => ({ default: m.UsersRbacView })),
);
const WorkflowsView = lazyWithRetry(() =>
  import("./WorkflowsView").then((m) => ({ default: m.WorkflowsView })),
);
const LaunchWorkflowModal = lazyWithRetry(() =>
  import("./WorkflowsView").then((m) => ({ default: m.LaunchWorkflowModal })),
);
const OnboardingWizard = lazyWithRetry(() =>
  import("./onboarding/OnboardingWizard").then((m) => ({
    default: m.OnboardingWizard,
  })),
);

const ENGINE_LABELS_GLOBAL: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

const GLOBAL_TEAM_MOBILE_TOOLS: ReadonlyArray<{
  id: GlobalTeamSubView;
  label: string;
  requiresUserManage?: boolean;
}> = [
  { id: "member_templates", label: "角色模板" },
  { id: "capabilities", label: "通用能力库" },
  { id: "nodes", label: "节点与治理" },
  { id: "users", label: "用户与权限", requiresUserManage: true },
  { id: "workflows", label: "工作流" },
  { id: "studio", label: "创作工作室" },
  { id: "overview", label: "项目总览" },
  { id: "global_chat", label: "全局调度" },
  { id: "discussions", label: "讨论室" },
];

export function AppShell() {
  const v3 = useOptionalWorkspaceV3();
  const allProjectsSubView = useAllProjectsSubView();
  const [globalTasksFilter, setGlobalTasksFilter] = useState<"all" | "running" | "needs_you">("all");
  const [localCommandPaletteOpen, setLocalCommandPaletteOpen] = useState(false);
  const commandPaletteOpen = v3 ? v3.commandPaletteOpen : localCommandPaletteOpen;
  const setCommandPaletteOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      if (v3) {
        const resolved = typeof next === "function" ? next(v3.commandPaletteOpen) : next;
        v3.setCommandPaletteOpen(resolved);
      } else {
        setLocalCommandPaletteOpen(next);
      }
    },
    [v3],
  );
  const {
    authStatus,
    user,
    can,
    orgFeatureFlags,
    orgMembersVersionByProject,
    pendingLanPairings,
    wsStatus,
    connectionChannel,
    activeTab,
    setActiveTab,
    settingsSection,
    selectedProjectId,
    projects,
    dagByProject,
    inbox,
    subscriptionUsage,
    subscriptionUsageLoading,
    subscriptionUsageError,
    refreshSubscriptionUsage,
    openSettings,
    navigationBackTarget,
    anyNavigationBackTarget,
    canGoBackNavigation,
    goBackNavigation,
    goForwardNavigation,
    clearNavigationBackTarget,
    dispatchOverview,
    projectViewMode,
    setProjectViewMode,
    knowledgeMobilePane,
    capabilitiesMobilePane,
    exitMobileSubPane,
    focusedWorkerSessionJobId,
    workerSessionReturnView,
    activeWorkerSessionHeader,
    openWorkerLiveSession,
    closeWorkerLiveSession,
    knowledgeCountByProject,
    bumpProjectDispatchVersion,
    isProjectSubviewUnread,
    markProjectSubviewSeen,
    isProjectOutcomeUnread,
    markProjectOutcomeSeen,
    rightDockOpen = false,
    activeRightDockTab = null,
    rightDockTabs = [],
    openRightDockPane,
    closeRightDock,
    popRightDockEscape,
    executionDrawerOpen,
    selectedExecutionDiffFilePath,
    clearReportFileDiff,
    openExecutionDrawer,
    toggleExecutionDrawer,
    closeExecutionDrawer,
    activeInspectorTaskId,
    setActiveInspectorTaskId,
    createProjectModalOpen,
    setCreateProjectModalOpen,
    accountModalOpen,
    setAccountModalOpen,
    onboardingOpen = false,
    launchWorkflowModalState,
    setLaunchWorkflowModalState,
    loadingData,
    syncStatus,
    syncError,
    retrySyncNow,
    serverRestartState,
    healthz,
    refreshHealthz,
    triggerServerRestart,
    triggerSelfRebuildAndRestart,
    triggerClientUiReload,
    refreshAll,
    refreshRuntimeAndDispatch,
    openCreateProjectModal,
    openProjectView,
    logout,
    col1Mode = "rail",
    col2Open = true,
    toggleCol1Mode,
    toggleCol2Open,
    setLeftSidebarCollapsed,
  } = useStudio();

  const [refreshingRuntime, setRefreshingRuntime] = useState(false);
  const [isLeftResizing, setIsLeftResizing] = useState(false);
  const [settingsSearchQuery, setSettingsSearchQuery] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [quotaPopoverOpen, setQuotaPopoverOpen] = useState(false);
  const [localNotificationCenterOpen, setLocalNotificationCenterOpen] = useState(false);
  const notificationCenterOpen = v3
    ? v3.notificationCenterOpen
    : localNotificationCenterOpen;
  const setNotificationCenterOpen = useCallback(
    (next: boolean) => {
      if (v3) {
        v3.setNotificationCenterOpen(next);
      } else {
        setLocalNotificationCenterOpen(next);
      }
    },
    [v3],
  );
  const notificationAnchorRef = useRef<HTMLButtonElement | null>(null);
  const notificationsStore = useNotificationsStore();
  const nativeNotificationsEnabled = useNativeNotificationsEnabled();
  const [recoveryDialogOpen, setRecoveryDialogOpen] = useState(false);
  const [mobileQuotaPopoverOpen, setMobileQuotaPopoverOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileDrawerAccountMenuOpen, setMobileDrawerAccountMenuOpen] = useState(false);
  const [mobileDrawerQuotaPopoverOpen, setMobileDrawerQuotaPopoverOpen] = useState(false);
  const [mobileTopAccountMenuOpen, setMobileTopAccountMenuOpen] = useState(false);
  const [mobileMeOpen, setMobileMeOpen] = useState(false);
  const [mobileStudioPagesOpen, setMobileStudioPagesOpen] = useState(false);
  const [mobileExitHintVisible, setMobileExitHintVisible] = useState(false);
  const [mobileCommInDetail, setMobileCommInDetail] = useState(false);
  const lastRootBackAtRef = useRef<number>(0);
  const mobileExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobileEdgeTouchRef = useRef<{ x: number; y: number } | null>(null);
  const [dismissedUpdateBuildId, setDismissedUpdateBuildId] = useState<string | null>(null);
  const [dismissedDefaultPwdNotice, setDismissedDefaultPwdNotice] = useState(false);
  const [reloadingLatestWeb, setReloadingLatestWeb] = useState(false);
  const [restartingBackendServer, setRestartingBackendServer] = useState(false);
  const [rebuildingBackendServer, setRebuildingBackendServer] = useState(false);
  const [desktopAppVersion, setDesktopAppVersion] = useState<string | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const hasEverConnectedWsRef = useRef(false);
  if (wsStatus === "connected") {
    hasEverConnectedWsRef.current = true;
  }
  const isWindowsElectron = isWindowsElectronRuntime();
  const isMacDesktop = isMacDesktopPlatform();
  useEffect(() => {
    if (activeTab !== "settings" && settingsSearchQuery) {
      setSettingsSearchQuery("");
    }
  }, [activeTab, settingsSearchQuery]);

  const showConnectionSyncBanner =
    serverRestartState.phase !== "idle" ||
    syncStatus === "error" ||
    (hasEverConnectedWsRef.current && wsStatus !== "connected");
  const isNativeApp = isNativeAppRuntime();
  const isLocalDesktopServer =
    isDesktopRuntime() && !getRelayAccessToken() && isLocalLoopbackServerUrl();
  const frontendFreshness = evaluateFrontendFreshness({
    clientBuildId: getClientWebBuildId(),
    healthz,
  });
  const desktopServerVersionLagging = Boolean(
    isLocalDesktopServer &&
      desktopAppVersion &&
      healthz?.serverVersion &&
      compareSemver(desktopAppVersion, healthz.serverVersion) > 0,
  );
  const needsServerRestart =
    frontendFreshness.serverRestartRecommended || desktopServerVersionLagging;
  const needsRepoRebuild =
    frontendFreshness.needsRebuild && !desktopServerVersionLagging;
  const canSelfRebuild =
    needsRepoRebuild &&
    healthz?.serverRuntimeMode === "repo_dev" &&
    can("governance_manage");
  const hasRuntimeDrift = Boolean(
    desktopServerVersionLagging ||
      frontendFreshness.serverRestartRecommended ||
      (!isNativeApp &&
        (frontendFreshness.clientBundleStale ||
          frontendFreshness.serverWebBuildMismatch)),
  );
  // 仅浏览器 / PWA 走页面刷新提示；桌面端与手机端由 NativeUpdateToast 走真自更新闭环，杜绝原生壳空转刷新
  const showFrontendUpdateToast = Boolean(
    !isQaUpdateToastSuppressed() &&
      !isNativeApp &&
      frontendFreshness.clientBundleStale &&
      frontendFreshness.latestWebBuildId &&
      dismissedUpdateBuildId !== frontendFreshness.latestWebBuildId,
  );
  const handleReloadLatestWeb = () => {
    setReloadingLatestWeb(true);
    void triggerClientUiReload().finally(() => {
      setReloadingLatestWeb(false);
    });
  };
  const handleRestartServerFromMenu = async (mode?: "immediate" | "drain") => {
    setRestartingBackendServer(true);
    setAccountMenuOpen(false);
    try {
      const res = await triggerServerRestart("menu_restart_server", { mode });
      if (res.ok) {
        await refreshHealthz(true);
      }
    } finally {
      setRestartingBackendServer(false);
    }
  };
  const handleSelfRebuildFromMenu = async () => {
    setRebuildingBackendServer(true);
    setAccountMenuOpen(false);
    try {
      await triggerSelfRebuildAndRestart({ reason: "menu_self_rebuild_restart" });
      await refreshHealthz(true);
    } finally {
      setRebuildingBackendServer(false);
    }
  };

  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let active = true;
    void bootstrapDesktopRuntime()
      .then((info) => {
        if (active && info?.appVersion) {
          setDesktopAppVersion(info.appVersion);
        }
        if (active && isElectronRuntime() && isConnectedToLocalDesktopServer()) {
          void syncElectronBrowserBridge();
        }
      })
      .catch(() => undefined);
    let unlistenRecovered: (() => void) | null = null;
    if (isElectronRuntime() && typeof window !== "undefined") {
      const bridge = (window as unknown as { gsDesktop?: GsDesktopBridge }).gsDesktop;
      const res = bridge?.listen?.("local-server-recovered", () => {
        if (active && isConnectedToLocalDesktopServer()) {
          void syncElectronBrowserBridge();
        }
      });
      if (typeof res === "function") {
        unlistenRecovered = res;
      } else if (res && typeof res.then === "function") {
        void res.then((fn) => {
          if (active) unlistenRecovered = fn;
          else fn();
        });
      }
    }
    return () => {
      active = false;
      unlistenRecovered?.();
    };
  }, []);

  useEffect(() => {
    const preload = () => {
      void importStudioSettingsView().catch(() => undefined);
      void importQuickTriageView().catch(() => undefined);
      void importBoardView().catch(() => undefined);
      void import("./ProjectTaskKanbanBoard").catch(() => undefined);
      void import("./ProjectTaskReportsView").catch(() => undefined);
      void import("./ProjectKnowledgeBaseView").catch(() => undefined);
      void import("./ProjectPreviewView").catch(() => undefined);
    };
    if (typeof window === "undefined") return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const idleId = win.requestIdleCallback(preload, { timeout: 1500 });
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(preload, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen]);

  const effectiveProject =
    selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null
      : projects[0] ?? null;
  const effectiveProjectId = effectiveProject?.id ?? null;

  useEffect(() => {
    return subscribeMobileKeyboard(() => undefined);
  }, []);

  const activeMobileSubPane: "list" | "reader" =
    activeTab === "chat"
      ? projectViewMode === "knowledge"
        ? knowledgeMobilePane
        : projectViewMode === "skills"
          ? capabilitiesMobilePane
          : "list"
      : activeTab === "capabilities"
        ? capabilitiesMobilePane
        : "list";

  const backStateRef = useRef({
    mobileQuotaPopoverOpen,
    mobileTopAccountMenuOpen,
    mobileDrawerAccountMenuOpen,
    mobileDrawerOpen,
    quotaPopoverOpen,
    accountMenuOpen,
    executionDrawerOpen,
    executionDiffOpen: Boolean(executionDrawerOpen && selectedExecutionDiffFilePath),
    activeInspectorTaskId,
    createProjectModalOpen,
    accountModalOpen,
    launchWorkflowModalOpen: launchWorkflowModalState.open,
    focusedWorkerSessionJobId,
    activeMobileSubPane,
    mobileMeOpen,
    canGoBackNavigation,
    activeTab,
    projectViewMode,
    isAllProjectsScope: Boolean(v3?.isAllProjectsScope),
  });
  backStateRef.current = {
    mobileQuotaPopoverOpen,
    mobileTopAccountMenuOpen,
    mobileDrawerAccountMenuOpen,
    mobileDrawerOpen,
    quotaPopoverOpen,
    accountMenuOpen,
    executionDrawerOpen,
    executionDiffOpen: Boolean(executionDrawerOpen && selectedExecutionDiffFilePath),
    activeInspectorTaskId,
    createProjectModalOpen,
    accountModalOpen,
    launchWorkflowModalOpen: launchWorkflowModalState.open,
    focusedWorkerSessionJobId,
    activeMobileSubPane,
    mobileMeOpen,
    canGoBackNavigation,
    activeTab,
    projectViewMode,
    isAllProjectsScope: Boolean(v3?.isAllProjectsScope),
  };

  const shortcutStateRef = useRef({
    rightDockOpen,
    activeRightDockTab,
    rightDockTabs,
    closeRightDock,
    openRightDockPane,
    notificationCenterOpen,
    popRightDockEscape,
    openSettings,
    settingsSection,
  });
  shortcutStateRef.current = {
    rightDockOpen,
    activeRightDockTab,
    rightDockTabs,
    closeRightDock,
    openRightDockPane,
    notificationCenterOpen,
    popRightDockEscape,
    openSettings,
    settingsSection,
  };

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.dataset.rightDockOpen = rightDockOpen ? "true" : "false";
    return () => {
      delete document.body.dataset.rightDockOpen;
    };
  }, [rightDockOpen]);

  useEffect(() => {
    return () => {
      if (mobileExitTimerRef.current) {
        clearTimeout(mobileExitTimerRef.current);
      }
    };
  }, []);

  const handleUnifiedMobileBack = useCallback(() => {
    const cur = backStateRef.current;
    const action = resolveMobileBackAction({
      ...cur,
      hasActiveOverlay: hasActiveBackOverlay(),
    });
    switch (action) {
      case "close_active_overlay":
        consumeTopBackOverlay();
        break;
      case "close_mobile_quota_popover":
        setMobileQuotaPopoverOpen(false);
        break;
      case "close_mobile_top_account_menu":
        setMobileTopAccountMenuOpen(false);
        break;
      case "close_mobile_drawer_account_menu":
        setMobileDrawerAccountMenuOpen(false);
        break;
      case "close_mobile_drawer":
        setMobileDrawerAccountMenuOpen(false);
        setMobileDrawerOpen(false);
        break;
      case "close_quota_popover":
        setQuotaPopoverOpen(false);
        break;
      case "close_account_menu":
        setAccountMenuOpen(false);
        break;
      case "close_execution_diff":
        clearReportFileDiff();
        break;
      case "close_execution_drawer":
        closeExecutionDrawer();
        break;
      case "close_task_inspector":
        setActiveInspectorTaskId(null);
        break;
      case "close_create_project_modal":
        setCreateProjectModalOpen(false);
        break;
      case "close_account_modal":
        setAccountModalOpen(false);
        break;
      case "close_launch_workflow_modal":
        setLaunchWorkflowModalState({ open: false });
        break;
      case "navigate_history_back":
        goBackNavigation();
        break;
      case "close_worker_live_session":
        closeWorkerLiveSession();
        break;
      case "exit_mobile_sub_pane":
        if (cur.activeTab === "capabilities" || cur.projectViewMode === "skills") {
          exitMobileSubPane("capabilities");
        } else if (cur.projectViewMode === "knowledge") {
          exitMobileSubPane("knowledge");
        } else if (cur.projectViewMode === "reports") {
          exitMobileSubPane("reports");
        }
        break;
      case "return_chat_view":
        setProjectViewMode("overview");
        break;
      case "close_mobile_me":
        setMobileMeOpen(false);
        setMobileStudioPagesOpen(false);
        break;
      case "return_global_home":
        setMobileMeOpen(false);
        setMobileStudioPagesOpen(false);
        setActiveTab("global_board", { navigationMode: "peer" });
        clearNavigationBackTarget();
        break;
      case "none": {
        if (isCapacitorRuntime()) {
          const now = Date.now();
          if (now - lastRootBackAtRef.current <= 2000) {
            lastRootBackAtRef.current = 0;
            setMobileExitHintVisible(false);
            if (mobileExitTimerRef.current) {
              clearTimeout(mobileExitTimerRef.current);
              mobileExitTimerRef.current = null;
            }
            void minimizeOrExitMobileApp();
          } else {
            lastRootBackAtRef.current = now;
            setMobileExitHintVisible(true);
            if (mobileExitTimerRef.current) {
              clearTimeout(mobileExitTimerRef.current);
            }
            mobileExitTimerRef.current = setTimeout(() => {
              setMobileExitHintVisible(false);
              mobileExitTimerRef.current = null;
            }, 2000);
          }
        }
        break;
      }
    }
  }, [
    clearNavigationBackTarget,
    clearReportFileDiff,
    closeExecutionDrawer,
    closeWorkerLiveSession,
    exitMobileSubPane,
    goBackNavigation,
    setAccountModalOpen,
    setActiveInspectorTaskId,
    setActiveTab,
    setCreateProjectModalOpen,
    setLaunchWorkflowModalState,
    setProjectViewMode,
  ]);

  useEffect(() => {
    return subscribeCapacitorBackButton(() => {
      handleUnifiedMobileBack();
    });
  }, [handleUnifiedMobileBack]);

  useEffect(() => {
    const isEditableElement = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return (
        el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        el.isContentEditable
      );
    };

    const handleShortcut = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key === "/" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !isEditableElement(event.target) &&
        !commandPaletteOpen &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        const col2SearchInput = document.querySelector(
          '[data-col2-search-input="true"]',
        ) as HTMLInputElement | null;
        if (
          col2SearchInput &&
          col2SearchInput.isConnected &&
          !col2SearchInput.disabled
        ) {
          event.preventDefault();
          col2SearchInput.focus();
          return;
        }
        event.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      if (matchesBrowserShortcut(event)) {
        event.preventDefault();
        const sc = shortcutStateRef.current;
        const curRight = sc.rightDockOpen && sc.activeRightDockTab?.kind === "browser";
        if (curRight && sc.closeRightDock) {
          sc.closeRightDock();
        } else {
          sc.openRightDockPane?.({
            kind: "browser",
            payload: { tabSlot: "default" },
          });
        }
        return;
      }
      if (matchesRightDockShortcut(event)) {
        const cur = backStateRef.current;
        const sc = shortcutStateRef.current;
        const inGlobalNav =
          cur.isAllProjectsScope ||
          cur.activeTab === "global_board" ||
          cur.activeTab === "global_chat";
        if (
          inGlobalNav ||
          cur.executionDrawerOpen ||
          (sc.rightDockTabs?.length ?? 0) > 0 ||
          (effectiveProjectId && cur.activeTab === "chat")
        ) {
          event.preventDefault();
          toggleExecutionDrawer(
            undefined,
            inGlobalNav ? "global_queue" : "project",
          );
        }
      } else if (matchesSettingsShortcut(event)) {
        event.preventDefault();
        setAccountMenuOpen(false);
        setQuotaPopoverOpen(false);
        const sc = shortcutStateRef.current;
        sc.openSettings(sc.settingsSection || "general");
      } else if (matchesCol1ToggleShortcut(event)) {
        event.preventDefault();
        toggleCol1Mode?.();
      } else if (matchesCol2ToggleShortcut(event)) {
        event.preventDefault();
        if (toggleCol2Open) {
          toggleCol2Open();
          setAccountMenuOpen(false);
          setQuotaPopoverOpen(false);
        } else {
          setLeftSidebarCollapsed((prev) => {
            const next = !prev;
            if (next) {
              setAccountMenuOpen(false);
              setQuotaPopoverOpen(false);
            }
            return next;
          });
        }
      } else if (
        ((event.metaKey && !event.ctrlKey && !event.altKey && event.key === "[") ||
          (event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            event.key === "ArrowLeft")) &&
        !event.shiftKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        goBackNavigation();
      } else if (
        ((event.metaKey && !event.ctrlKey && !event.altKey && event.key === "]") ||
          (event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            event.key === "ArrowRight")) &&
        !event.shiftKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        goForwardNavigation();
      } else if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        const cur = backStateRef.current;
        const sc = shortcutStateRef.current;
        const localChromeOpen =
          cur.mobileDrawerOpen ||
          cur.mobileTopAccountMenuOpen ||
          cur.mobileDrawerAccountMenuOpen ||
          cur.accountMenuOpen ||
          cur.quotaPopoverOpen ||
          cur.mobileQuotaPopoverOpen ||
          cur.createProjectModalOpen ||
          cur.accountModalOpen ||
          sc.notificationCenterOpen ||
          commandPaletteOpen;
        if (!localChromeOpen) {
          const outcome = handleRightDockEscape({
            hasActiveOverlay: hasActiveBackOverlay(),
            consumeOverlay: consumeTopBackOverlay,
            activeElement:
              typeof document !== "undefined"
                ? (document.activeElement as HTMLElement | null)
                : null,
            dockOpen: cur.executionDrawerOpen,
            popDockEscape: () => {
              if (sc.popRightDockEscape) {
                return sc.popRightDockEscape();
              }
              closeExecutionDrawer();
              return "collapse_dock";
            },
          });
          if (outcome !== "none") {
            event.preventDefault();
          }
        }
      }
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (event.button === 3) {
        event.preventDefault();
        goBackNavigation();
      } else if (event.button === 4) {
        event.preventDefault();
        goForwardNavigation();
      }
    };

    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    closeExecutionDrawer,
    commandPaletteOpen,
    effectiveProjectId,
    goBackNavigation,
    rightDockTabs?.length,
    goForwardNavigation,
    setLeftSidebarCollapsed,
    toggleCol1Mode,
    toggleCol2Open,
    setCommandPaletteOpen,
    toggleExecutionDrawer,
  ]);

  const inboxCount = inbox.blockers.length + inbox.gates.length;
  const triageCount =
    dispatchOverview.pendingDecisions.length +
    (dispatchOverview.pendingEvolutionCount ?? 0) +
    inboxCount;

  const overviewByProjectId = new Map(
    dispatchOverview.projects.map((item) => [item.projectId, item]),
  );

  const activeOverview = effectiveProject
    ? overviewByProjectId.get(effectiveProject.id)
    : undefined;
  const activeProjectDags = effectiveProject
    ? dagByProject[effectiveProject.id]?.tasks ?? []
    : [];
  const topbarRunningCount =
    (activeOverview?.runningCount ?? activeOverview?.activeWorkersCount ?? 0) +
    activeProjectDags.filter((t) => t.status === "in_progress").length;
  const inWorkerLiveSession = Boolean(
    activeTab === "chat" && effectiveProject && focusedWorkerSessionJobId,
  );

  const handleRefreshRuntime = async () => {
    if (refreshingRuntime) {
      return;
    }
    setRefreshingRuntime(true);
    try {
      await refreshRuntimeAndDispatch({ forceRefreshRuntime: true });
      await refreshAll();
      if (effectiveProject?.id) {
        bumpProjectDispatchVersion(effectiveProject.id);
      }
    } catch {
      // 报错可在设置页或弹窗查看
    } finally {
      setRefreshingRuntime(false);
    }
  };

  const prevDrillTargetRef = useRef(anyNavigationBackTarget);
  useEffect(() => {
    const prev = prevDrillTargetRef.current;
    prevDrillTargetRef.current = anyNavigationBackTarget;
    if (
      v3?.isAllProjectsScope &&
      anyNavigationBackTarget &&
      anyNavigationBackTarget !== prev &&
      anyNavigationBackTarget.trigger === "drill" &&
      activeTab === "chat" &&
      selectedProjectId &&
      selectedProjectId !== "all"
    ) {
      v3.selectSingleProjectScope("");
    }
  }, [activeTab, anyNavigationBackTarget, selectedProjectId, v3]);

  const isAllProjectsMode = Boolean(v3?.isAllProjectsScope) && activeTab !== "settings";
  const prevActiveTabRef = useRef(activeTab);
  useEffect(() => {
    const prevTab = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTab;
    if (
      v3?.isAllProjectsScope &&
      prevTab === "settings" &&
      activeTab === "chat" &&
      projectViewMode === "team" &&
      v3.teamSubView === "project_settings"
    ) {
      v3.selectSingleProjectScope("");
      return;
    }
    if (!isAllProjectsMode || prevTab === activeTab) return;
    if (
      activeTab === "capabilities" ||
      activeTab === "member_templates" ||
      activeTab === "nodes" ||
      activeTab === "users"
    ) {
      setAllProjectsTeamSubView(activeTab);
    } else if (activeTab === "workflows" || activeTab === "studio") {
      setAllProjectsBoardSubView(activeTab);
    } else if (activeTab === "global_board" || activeTab === "global_home") {
      setAllProjectsBoardSubView("overview");
    } else if (activeTab === "global_chat" || activeTab === "discussions") {
      setAllProjectsCommSubView(activeTab);
    }
  }, [activeTab, isAllProjectsMode, projectViewMode, v3]);
  const effectiveAllProjectsDomain = resolveRailDomain(
    v3?.activeDomain ?? "tasks",
    activeTab,
  );

  const renderGlobalTeamTargetView = (tool: GlobalTeamSubView) => {
    switch (tool) {
      case "capabilities":
        return <CapabilitiesView />;
      case "nodes":
        return <NodesAndGovernanceView />;
      case "users":
        return can("user_manage") ? <UsersRbacView /> : <MemberTemplatesView />;
      case "workflows":
        return <WorkflowsView />;
      case "studio":
        return <GameCreatorStudioView />;
      case "overview":
        return <GlobalOverviewView />;
      case "global_chat":
        return <StudioGlobalDispatcherChatView />;
      case "discussions":
        return <DiscussionsView />;
      case "member_templates":
      default:
        return orgFeatureFlags?.org_member_templates_v1 !== false ? (
          <MemberTemplatesView />
        ) : (
          <CapabilitiesView />
        );
    }
  };

  const renderAllProjectsTasksView = () => {
    const attentionById = v3?.projectAttentionById ?? {};
    const pulseById = new Map(
      (dispatchOverview.projects ?? []).map((p) => [p.projectId, p]),
    );
    const groups = projects
      .map((proj) => {
        const dagTasks = dagByProject[proj.id]?.tasks ?? [];
        const activeTasks = dagTasks.filter(
          (t) => t.status === "in_progress" || t.status === "blocked" || t.status === "in_review",
        );
        const pendingNeedsYou = (v3?.needsYouItems ?? []).filter(
          (item) => item.projectId === proj.id,
        );
        const attn = attentionById[proj.id];
        const pulse = pulseById.get(proj.id);
        const runningCount = Math.max(
          attn?.runningCount ?? 0,
          pulse?.runningCount ?? pulse?.activeWorkersCount ?? 0,
          dagTasks.filter((t) => t.status === "in_progress").length,
        );
        const needsCount = Math.max(
          attn?.needsYouCount ?? 0,
          pendingNeedsYou.length,
          pulse?.pendingDecisionCount ?? 0,
        );
        return {
          proj,
          activeTasks,
          pendingNeedsYou,
          runningCount,
          needsCount,
        };
      })
      .filter((entry) => {
        if (globalTasksFilter === "running") return entry.runningCount > 0;
        if (globalTasksFilter === "needs_you") return entry.needsCount > 0;
        return true;
      });

    return (
      <div
        data-testid="all-projects-tasks-view"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="global-tasks-header"
          data-v2-page-header="true"
          data-v3-title-row="true"
          className="gs-v2-page-header hidden lg:flex h-[48px]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Col2RestoreTrigger slotMode="inline" />
            <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              跨项目任务
            </h1>
            <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
              {projects.length} 个项目
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconActionButton
              icon="refresh"
              label="刷新跨项目任务"
              loading={Boolean(v3?.overviewLoading)}
              onClick={() => void v3?.refreshOverview?.()}
            />
            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider />
            </div>
          </div>
        </header>

        <div className="flex h-[40px] shrink-0 items-center gap-1 gs-hairline-b px-4 lg:px-6">
          {(
            [
              { id: "all", label: "全部项目" },
              { id: "running", label: "推进中" },
              { id: "needs_you", label: "待拍板" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`global-tasks-filter-${opt.id}`}
              data-active={globalTasksFilter === opt.id ? "true" : "false"}
              onClick={() => setGlobalTasksFilter(opt.id)}
              className={`inline-flex h-[26px] items-center rounded-[6px] border-0 px-2.5 text-[12px] transition-colors ${
                globalTasksFilter === opt.id
                  ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-semibold text-[var(--foreground)]"
                  : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 lg:px-6 lg:py-5">
          {projects.length === 0 ? (
            <div className="mx-auto flex max-w-[420px] flex-col items-center gap-3 py-16 text-center">
              <StudioIcon name="clipboard-check" size="md" tone="muted" />
              <div className="text-[14px] font-semibold text-[var(--foreground)]">
                暂无项目任务
              </div>
              <p className="m-0 text-[12px] text-[var(--muted-foreground)]">
                创建第一个项目后即可跨项目追踪任务与待拍板事项。
              </p>
              <button
                type="button"
                data-variant="primary"
                onClick={() => openCreateProjectModal("idea")}
                className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新建项目</span>
              </button>
            </div>
          ) : groups.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-[var(--muted-foreground)]">
              当前筛选下没有匹配的项目任务
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-3">
              {groups.map(({ proj, activeTasks, pendingNeedsYou, runningCount, needsCount }) => (
                <section
                  key={proj.id}
                  data-testid={`global-tasks-group-${proj.id}`}
                  className="gs-squircle rounded-[10px] bg-[var(--board-column-bg,var(--gs-surface-subtle))] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 gs-hairline-b">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`gs-v2-proj-badge !h-[24px] !w-[24px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                      >
                        {getProjectInitial(proj)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-[var(--foreground)]">
                          {proj.name}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)] tabular-nums">
                          <span>{ENGINE_LABELS_GLOBAL[proj.engineType] ?? proj.engineType}</span>
                          <span>·</span>
                          <span>{runningCount} 推进中</span>
                          <span>·</span>
                          <span>{needsCount} 待拍板</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        data-testid={`global-tasks-enter-${proj.id}`}
                        onClick={() => {
                          v3?.selectSingleProjectScope(proj.id);
                          if (v3?.enterProjectTasks) {
                            v3.enterProjectTasks(proj.id, { navigationMode: "peer" });
                          } else {
                            openProjectView(proj.id, "board", { navigationMode: "peer" });
                          }
                        }}
                        className="inline-flex h-[28px] items-center rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                      >
                        进入任务
                      </button>
                      <button
                        type="button"
                        data-testid={`global-tasks-board-${proj.id}`}
                        onClick={() => {
                          v3?.selectSingleProjectScope(proj.id);
                          if (v3?.enterProjectBoard) {
                            v3.enterProjectBoard(proj.id, { navigationMode: "peer" });
                          } else {
                            openProjectView(proj.id, "overview", { navigationMode: "peer" });
                          }
                        }}
                        className="inline-flex h-[28px] items-center rounded-[6px] border-0 bg-transparent px-2 text-[12px] text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        看板
                      </button>
                    </div>
                  </div>
                  {activeTasks.length === 0 && pendingNeedsYou.length === 0 ? (
                    <div className="pt-2.5 text-[12px] text-[var(--muted-foreground)]">
                      当前无推进中或待拍板事项，可进入项目查看完整任务清单。
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-col gap-1">
                      {pendingNeedsYou.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="flex min-w-0 items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12px] text-[var(--foreground)]"
                        >
                          <span className="min-w-0 truncate">{item.title}</span>
                          <span className="shrink-0 text-[11px] text-[var(--warning)]">
                            待拍板
                          </span>
                        </div>
                      ))}
                      {activeTasks.slice(0, 4).map((task) => (
                        <div
                          key={task.id}
                          className="flex min-w-0 items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12px] text-[var(--muted-foreground)]"
                        >
                          <span className="min-w-0 truncate text-[var(--foreground)]">
                            {task.title}
                          </span>
                          <span className="shrink-0 text-[11px]">
                            {task.status === "blocked"
                              ? "阻塞"
                              : task.status === "in_review"
                                ? "待验收"
                                : "进行中"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderAllProjectsDocsView = () => (
    <div
      data-testid="all-projects-docs-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <header
        data-testid="global-docs-header"
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-v2-page-header hidden lg:flex h-[48px]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Col2RestoreTrigger slotMode="inline" />
          <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            跨项目文档
          </h1>
        </div>
        <div className="hidden lg:inline-flex items-center">
          <RightDockUtilityCluster showDivider />
        </div>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-5 lg:px-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
          <div className="space-y-1">
            <h2 className="m-0 text-[15px] font-semibold text-[var(--foreground)]">
              请选择具体项目查阅其核心三账本与项目 Wiki
            </h2>
            <p className="m-0 text-[12px] text-[var(--muted-foreground)]">
              每个项目的约束账本、结构地图、进度摘要与设计文档独立归档，点击任意项目即可切入阅读。
            </p>
          </div>
          {projects.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-14 text-center">
              <StudioIcon name="book-open" size="md" tone="muted" />
              <div className="text-[14px] font-semibold text-[var(--foreground)]">
                暂无项目文档
              </div>
              <button
                type="button"
                data-variant="primary"
                onClick={() => openCreateProjectModal("idea")}
                className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新建项目</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((proj) => {
                const docCount = knowledgeCountByProject?.[proj.id] ?? 0;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    data-testid={`global-docs-card-${proj.id}`}
                    onClick={() => {
                      v3?.selectSingleProjectScope(proj.id);
                      openProjectView(proj.id, "knowledge", { navigationMode: "peer" });
                    }}
                    className="gs-squircle flex flex-col items-stretch overflow-hidden gap-2 rounded-[10px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] p-4 text-left transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`gs-v2-proj-badge !h-[26px] !w-[26px] !rounded-[7px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                      >
                        {getProjectInitial(proj)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold text-[var(--foreground)]">
                          {proj.name}
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                          {ENGINE_LABELS_GLOBAL[proj.engineType] ?? proj.engineType} · {docCount} 篇文档
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const renderAllProjectsPreviewView = () => (
    <div
      data-testid="all-projects-preview-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <header
        data-testid="global-preview-header"
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-v2-page-header hidden lg:flex h-[48px]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Col2RestoreTrigger slotMode="inline" />
          <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            跨项目游戏预览
          </h1>
        </div>
        <div className="hidden lg:inline-flex items-center">
          <RightDockUtilityCluster showDivider />
        </div>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-5 lg:px-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
          <div className="space-y-1">
            <h2 className="m-0 text-[15px] font-semibold text-[var(--foreground)]">
              选择项目进入实时游戏预览
            </h2>
            <p className="m-0 text-[12px] text-[var(--muted-foreground)]">
              点击任意项目将切换到该项目并在主画布启动 Web 或 Unity Live 预览（不自动弹出右侧栏）。
            </p>
          </div>
          {projects.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-14 text-center">
              <StudioIcon name="gamepad" size="md" tone="muted" />
              <div className="text-[14px] font-semibold text-[var(--foreground)]">
                暂无可预览项目
              </div>
              <button
                type="button"
                data-variant="primary"
                onClick={() => openCreateProjectModal("idea")}
                className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新建项目</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((proj) => (
                <div
                  key={proj.id}
                  data-testid={`global-preview-card-${proj.id}`}
                  className="gs-squircle flex flex-col justify-between gap-3 rounded-[10px] bg-[var(--board-column-bg,var(--gs-surface-subtle))] p-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`gs-v2-proj-badge !h-[26px] !w-[26px] !rounded-[7px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                    >
                      {getProjectInitial(proj)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold text-[var(--foreground)]">
                        {proj.name}
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {ENGINE_LABELS_GLOBAL[proj.engineType] ?? proj.engineType} ·{" "}
                        {proj.status === "paused" ? "已暂停" : "就绪"}
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid={`global-preview-enter-${proj.id}`}
                      onClick={() => {
                        v3?.selectSingleProjectScope(proj.id);
                        openProjectView(proj.id, "preview", { navigationMode: "peer" });
                      }}
                      className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2.5 text-[12px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <StudioIcon name="play" size="xs" />
                      <span>进入预览</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const renderMainView = () => {
    if (isMobileViewport && mobileStudioPagesOpen) {
      return (
        <MobileStudioPagesList
          needsYouCount={v3?.needsYouCount ?? triageCount}
          onBack={() => {
            setMobileStudioPagesOpen(false);
            setMobileMeOpen(true);
          }}
          onNavigate={(tab) => {
            setMobileStudioPagesOpen(false);
            setMobileMeOpen(false);
            setActiveTab(tab, { navigationMode: "peer" });
            clearNavigationBackTarget();
          }}
        />
      );
    }
    if (isMobileViewport && mobileMeOpen) {
      return (
        <MobileMePage
          displayName={user?.displayName || user?.username || "制作人"}
          username={user?.username || "producer"}
          roleLabel={roleLabel}
          avatarId={user?.avatarId}
          avatarUrl={user?.avatarUrl}
          mustChangePassword={Boolean(user?.mustChangePassword)}
          connectionLabel={mobileConnectionLabel}
          serverVersion={healthz?.serverVersion ?? null}
          usage={subscriptionUsage}
          usageLoading={subscriptionUsageLoading}
          usageError={subscriptionUsageError}
          showMemberTemplates={orgFeatureFlags?.org_member_templates_v1 !== false}
          unreadNotificationsCount={v3?.needsYouCount ?? triageCount}
          onOpenQuota={() => {
            if (!subscriptionUsage && !subscriptionUsageLoading) {
              void refreshSubscriptionUsage(false);
            }
            setQuotaPopoverOpen(true);
          }}
          onOpenSettings={(section) => {
            setMobileMeOpen(false);
            setMobileStudioPagesOpen(false);
            openSettings(section);
          }}
          onOpenStudioPages={() => {
            setMobileMeOpen(false);
            setMobileStudioPagesOpen(true);
          }}
          onOpenNotifications={() => {
            setQuotaPopoverOpen(false);
            setNotificationCenterOpen(true);
          }}
          onOpenSearch={() => setCommandPaletteOpen(true)}
          onOpenMemberTemplates={
            orgFeatureFlags?.org_member_templates_v1 !== false
              ? () => {
                  setMobileMeOpen(false);
                  setMobileStudioPagesOpen(false);
                  setActiveTab("member_templates", { navigationMode: "peer" });
                  clearNavigationBackTarget();
                }
              : undefined
          }
          onOpenAccountModal={() => setAccountModalOpen(true)}
          onRefreshAll={() => void refreshAll()}
          onLogout={() => void logout()}
        />
      );
    }
    if (isAllProjectsMode) {
      switch (effectiveAllProjectsDomain) {
        case "inbox":
          return isMobileViewport ? <MobileNeedsYouPage /> : <QuickTriageView />;
        case "comm":
          return (
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {isMobileViewport ? (
                <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto gs-hairline-b px-3">
                  {(
                    [
                      { id: "global_chat", label: "全局调度" },
                      { id: "discussions", label: "方案讨论室" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAllProjectsCommSubView(item.id)}
                      className={`inline-flex h-[28px] shrink-0 items-center rounded-[6px] border-0 px-2.5 text-[12px] ${
                        allProjectsSubView.comm === item.id
                          ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                          : "bg-transparent text-[var(--muted-foreground)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {allProjectsSubView.comm === "discussions" ? (
                  <DiscussionsView />
                ) : (
                  <StudioGlobalDispatcherChatView />
                )}
              </div>
            </div>
          );
        case "tasks":
          return renderAllProjectsTasksView();
        case "board":
          return (
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {isMobileViewport ? (
                <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto gs-hairline-b px-3">
                  {(
                    [
                      { id: "overview", label: "全部项目总览" },
                      { id: "workflows", label: "工作流编排" },
                      { id: "studio", label: "创作工作室" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAllProjectsBoardSubView(item.id)}
                      className={`inline-flex h-[28px] shrink-0 items-center rounded-[6px] border-0 px-2.5 text-[12px] ${
                        allProjectsSubView.board === item.id
                          ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                          : "bg-transparent text-[var(--muted-foreground)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {allProjectsSubView.board === "workflows" ? (
                  <WorkflowsView />
                ) : allProjectsSubView.board === "studio" ? (
                  <GameCreatorStudioView />
                ) : (
                  <GlobalOverviewView />
                )}
              </div>
            </div>
          );
        case "docs":
          return renderAllProjectsDocsView();
        case "team":
          return (
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {isMobileViewport ? (
                <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto gs-hairline-b px-3">
                  {GLOBAL_TEAM_MOBILE_TOOLS.filter(
                    (tool) => !tool.requiresUserManage || can("user_manage"),
                  ).map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => setAllProjectsTeamSubView(tool.id)}
                      className={`inline-flex h-[28px] shrink-0 items-center rounded-[6px] border-0 px-2.5 text-[12px] ${
                        allProjectsSubView.team === tool.id
                          ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                          : "bg-transparent text-[var(--muted-foreground)]"
                      }`}
                    >
                      {tool.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {renderGlobalTeamTargetView(allProjectsSubView.team)}
              </div>
            </div>
          );
        case "preview":
          return renderAllProjectsPreviewView();
      }
    }
    switch (activeTab) {
      case "chat":
        if (focusedWorkerSessionJobId) {
          return <ProjectDispatcherChatView />;
        }
        if (projectViewMode === "overview" || projectViewMode === "board" || projectViewMode === "reports") {
          return <ProjectBoardHome />;
        }
        if (projectViewMode === "comm" || projectViewMode === "chat") {
          return <CommunicationHome />;
        }
        return <ProjectDispatcherChatView />;
      case "global_home":
      case "global_board":
        return <GlobalOverviewView />;
      case "global_chat":
        return <StudioGlobalDispatcherChatView />;
      case "triage":
        return isMobileViewport ? <MobileNeedsYouPage /> : <QuickTriageView />;
      case "settings":
        return (
          <StudioSettingsView
            externalSidebarNav={!isMobileViewport}
            searchQuery={settingsSearchQuery}
            onSearchQueryChange={setSettingsSearchQuery}
            onBackToSettingsHome={isMobileViewport ? () => setMobileMeOpen(true) : undefined}
          />
        );
      case "dashboard":
        return <DashboardView />;
      case "studio":
        return <GameCreatorStudioView />;
      case "inbox":
        return isMobileViewport ? <MobileNeedsYouPage /> : <InboxView />;
      case "discussions":
        return <DiscussionsView />;
      case "board":
        return <BoardView />;
      case "chats":
        return <ChatsView />;
      case "capabilities":
        return <CapabilitiesView />;
      case "member_templates":
        return orgFeatureFlags?.org_member_templates_v1 !== false ? (
          <MemberTemplatesView />
        ) : (
          <CapabilitiesView />
        );
      case "workflows":
        return <WorkflowsView />;
      case "users":
        return can("user_manage") ? (
          <UsersRbacView />
        ) : (
          <ProjectDispatcherChatView />
        );
      case "nodes":
        return <NodesAndGovernanceView />;
    }
  };

  const inGlobalView =
    activeTab === "global_board" || activeTab === "global_chat";
  const inStudioGlobalScope =
    inGlobalView ||
    activeTab === "capabilities" ||
    activeTab === "member_templates";
  const [projectOrgSummaryByProject, setProjectOrgSummaryByProject] = useState<
    Record<
      string,
      {
        count: number;
        director: ProjectOrgMember | null;
        members: ProjectOrgMember[];
      }
    >
  >({});
  const [addMemberModalProjectId, setAddMemberModalProjectId] = useState<string | null>(null);
  const [createGroupModalOpen, setCreateGroupModalOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > 0 && window.innerWidth < 1024 : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      setIsMobileViewport(window.innerWidth > 0 && window.innerWidth < 1024);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => {
    const targetProjectId =
      effectiveProject?.id ??
      (selectedProjectId && selectedProjectId !== "all" ? selectedProjectId : null);
    if (
      !targetProjectId ||
      orgFeatureFlags?.org_member_templates_v1 === false
    ) {
      return;
    }
    let cancelled = false;
    void api
      .listProjectOrgMembers(targetProjectId)
      .then((res) => {
        if (cancelled) return;
        const members = (res.members ?? []).filter((m) => m.enabled);
        const director =
          members.find((m) => m.orgRole === "director" && isBotMemberKind(m.kind)) ??
          members.find((m) => isBotMemberKind(m.kind)) ??
          null;
        setProjectOrgSummaryByProject((prev) => ({
          ...prev,
          [targetProjectId]: {
            count: members.length,
            director,
            members,
          },
        }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    effectiveProject?.id,
    selectedProjectId,
    orgFeatureFlags?.org_member_templates_v1,
    effectiveProject?.id
      ? orgMembersVersionByProject?.[effectiveProject.id]
      : 0,
  ]);
  const mobileConnectionLabel = formatMobileConnectionLabel(
    connectionChannel,
    wsStatus,
  );
  const mobileGlobalRunningCount = useMemo(
    () =>
      dispatchOverview.projects.reduce(
        (acc, p) => acc + (p.runningCount ?? p.activeWorkersCount ?? 0),
        0,
      ),
    [dispatchOverview.projects],
  );
  const displayInitial = (user?.displayName || user?.username || "创")
    .slice(0, 1)
    .toUpperCase();
  const roleLabel =
    user?.role === "admin"
      ? "管理员"
      : user?.role === "producer"
        ? "制作人"
        : "协作者";

  const outletMeta = (() => {
    if (activeTab === "global_board" || (activeTab === "global_home" && !isMobileViewport)) {
      return {
        title: "全局总览",
        subtitle: "跨项目进度、风险与待拍板汇总",
        showBackToGlobal: false,
        contextLabel: "全局总览",
        showCreateAction: true,
      };
    }
    if (activeTab === "chat" && effectiveProject) {
      const modeSub: Record<ProjectViewMode, string> = {
        overview: "项目概览与看板",
        comm: "沟通",
        chat: "总控对话",
        board: "任务看板",
        reports: "任务报告",
        knowledge: "Wiki",
        skills: "项目能力",
        preview: "游戏预览",
        team: "成员与权限",
      };
      const sub = modeSub[projectViewMode] ?? "工作区";
      return {
        title: effectiveProject.name,
        subtitle: sub,
        showBackToGlobal: true,
        contextLabel: `${effectiveProject.name} · ${sub}`,
        showCreateAction: false,
      };
    }
    const tabTitle: Partial<Record<StudioTab, [string, string]>> = {
      global_chat: ["全局调度", "跨项目调度与总管协作"],
      triage: ["待我拍板", "集中审阅决策与审批"],
      inbox: ["待我拍板", "收件箱与待处理提醒"],
      settings: ["设置中心", SETTINGS_SECTION_LABELS[settingsSection] ?? "常规"],
      dashboard: ["游戏大厅", "工作室项目总览"],
      studio: ["创作工作室", "方案与创意工作台"],
      discussions: ["方案讨论室", "跨成员方案讨论"],
      board: ["研发看板", "工作室任务看板"],
      chats: ["AI 会话", "执行会话历史"],
      capabilities: ["通用能力库", "技能与工具包"],
      member_templates: ["成员模板与能力", "角色模板与能力配置"],
      workflows: ["工作流编排", "自动化研发流程"],
      users: ["用户与权限", "账号与访问控制"],
      nodes: ["节点与治理", "Runner 与算力治理"],
    };
    const [t, s] = tabTitle[activeTab] ?? ["GameStudio", ""];
    return {
      title: t,
      subtitle: s,
      showBackToGlobal: activeTab !== "settings",
      contextLabel: t,
      showCreateAction: false,
    };
  })();

  const isEdgeToEdgeMain =
    isAllProjectsMode ||
    (isMobileViewport && (mobileMeOpen || mobileStudioPagesOpen)) ||
    activeTab === "global_home" ||
    activeTab === "global_board" ||
    activeTab === "chat" ||
    activeTab === "global_chat" ||
    activeTab === "triage" ||
    activeTab === "inbox" ||
    activeTab === "capabilities" ||
    activeTab === "studio" ||
    activeTab === "discussions" ||
    activeTab === "workflows" ||
    activeTab === "member_templates" ||
    activeTab === "nodes" ||
    activeTab === "users" ||
    (!isMobileViewport && activeTab === "settings");

  const activeMobileRootTab: MobileRootTab = resolveMobileRootTab(activeTab, mobileMeOpen);
  const handleSelectMobileRootTab = (next: MobileRootTab) => {
    setMobileDrawerOpen(false);
    setMobileTopAccountMenuOpen(false);
    setMobileQuotaPopoverOpen(false);
    setMobileStudioPagesOpen(false);
    if (next === "me") {
      setMobileMeOpen(true);
      return;
    }
    setMobileMeOpen(false);
    if (next === "overview") {
      setActiveTab("global_board", { navigationMode: "peer" });
      clearNavigationBackTarget();
      return;
    }
    if (next === "triage") {
      setActiveTab("triage", { navigationMode: "peer" });
      clearNavigationBackTarget();
      return;
    }
    if (effectiveProject) {
      openProjectView(effectiveProject.id, projectViewMode === "comm" || projectViewMode === "chat" ? "comm" : "overview", {
        navigationMode: "peer",
      });
    } else {
      setActiveTab("global_board", { navigationMode: "peer" });
    }
  };
  const mergedNotifications = useMemo(
    () =>
      mergeNotificationEntries({
        storeItems: notificationsStore.items,
        readExternalIds: notificationsStore.readExternalIds,
        needsYouItems: v3?.needsYouItems,
        orgInbox: v3?.orgInbox,
        pendingLanPairings,
      }),
    [
      notificationsStore.items,
      notificationsStore.readExternalIds,
      pendingLanPairings,
      v3?.needsYouItems,
      v3?.orgInbox,
    ],
  );

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    void syncNativeNotifications(mergedNotifications, {
      enabled: nativeNotificationsEnabled,
    });
  }, [authStatus, mergedNotifications, nativeNotificationsEnabled]);

  const unreadNotificationsCount = useMemo(
    () => mergedNotifications.reduce((count, entry) => count + (entry.read ? 0 : 1), 0),
    [mergedNotifications],
  );

  const nativeTapRouteRef = useRef<(payload: NativeNotificationTapPayload) => void>(
    () => undefined,
  );
  nativeTapRouteRef.current = (payload) => {
    if (payload.notificationId) {
      markNotificationRead(payload.notificationId, payload.source === "external");
    }
    if (payload.category === "needs_you") {
      if (isMobileViewport) {
        handleSelectMobileRootTab("triage");
      } else {
        openRightDockPane?.({
          kind: "needs_you_queue",
          title: "待我拍板",
          payload: {},
        });
      }
      return;
    }
    if (payload.category === "pairing") {
      setMobileMeOpen(false);
      setMobileStudioPagesOpen(false);
      openSettings("network");
      return;
    }
    if (payload.projectId) {
      setMobileMeOpen(false);
      setMobileStudioPagesOpen(false);
      openProjectView(
        payload.projectId,
        payload.category === "mention" ? "comm" : "overview",
        { navigationMode: "drill" },
      );
      return;
    }
    setNotificationCenterOpen(true);
  };

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    return registerNativeNotificationTapHandler((payload) => {
      nativeTapRouteRef.current(payload);
    });
  }, [authStatus]);

  const showMobileProjectHeader = Boolean(
    isMobileViewport &&
      !isAllProjectsMode &&
      !mobileMeOpen &&
      !mobileStudioPagesOpen &&
      activeTab === "chat" &&
      (projectViewMode === "overview" || projectViewMode === "comm") &&
      !inWorkerLiveSession &&
      activeMobileSubPane !== "reader" &&
      effectiveProject,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onCommDetailChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ inDetail?: boolean }>).detail;
      setMobileCommInDetail(Boolean(detail?.inDetail));
    };
    window.addEventListener("gs:mobile-comm-detail-change", onCommDetailChange);
    return () => {
      window.removeEventListener("gs:mobile-comm-detail-change", onCommDetailChange);
    };
  }, []);

  useEffect(() => {
    if (!(activeTab === "chat" && (projectViewMode === "comm" || projectViewMode === "chat"))) {
      setMobileCommInDetail(false);
    }
  }, [activeTab, projectViewMode]);

  const hideMobileShellHeaderForReportReader = Boolean(
    isMobileViewport &&
      !mobileMeOpen &&
      !mobileStudioPagesOpen &&
      activeTab === "chat" &&
      projectViewMode === "knowledge" &&
      knowledgeMobilePane === "reader" &&
      !inWorkerLiveSession,
  );
  const hideMobileShellHeaderForCommDetail = Boolean(
    isMobileViewport &&
      !mobileMeOpen &&
      !mobileStudioPagesOpen &&
      activeTab === "chat" &&
      (projectViewMode === "comm" || projectViewMode === "chat") &&
      mobileCommInDetail &&
      !inWorkerLiveSession,
  );
  const mobileMode: "board" | "comm" =
    projectViewMode === "comm" || projectViewMode === "chat" ? "comm" : "board";

  const hideOutletHeader = (() => {
    if (isAllProjectsMode) return true;
    if (inWorkerLiveSession) return true;
    if (activeTab === "global_board" || activeTab === "global_home") {
      return !isMobileViewport;
    }
    if (activeTab === "chat") {
      return (
        projectViewMode === "overview" ||
        projectViewMode === "comm" ||
        projectViewMode === "board" ||
        projectViewMode === "preview" ||
        projectViewMode === "knowledge" ||
        projectViewMode === "reports" ||
        projectViewMode === "skills" ||
        projectViewMode === "team"
      );
    }
    return (
      activeTab === "triage" ||
      activeTab === "discussions" ||
      activeTab === "workflows" ||
      activeTab === "nodes" ||
      activeTab === "settings" ||
      activeTab === "capabilities" ||
      activeTab === "member_templates" ||
      activeTab === "users" ||
      activeTab === "studio" ||
      activeTab === "board" ||
      activeTab === "dashboard"
    );
  })();

  const legacyToolTabWithOwnHeader =
    activeTab === "workflows" ||
    activeTab === "member_templates" ||
    activeTab === "studio" ||
    activeTab === "users" ||
    activeTab === "nodes" ||
    activeTab === "board";

  const primaryProjectDomainWithOwnHeader =
    activeTab === "chat" &&
    (projectViewMode === "board" ||
      projectViewMode === "overview" ||
      projectViewMode === "knowledge" ||
      projectViewMode === "reports" ||
      projectViewMode === "comm" ||
      projectViewMode === "chat" ||
      projectViewMode === "team" ||
      projectViewMode === "skills" ||
      projectViewMode === "preview");

  const desktopBackButton =
    navigationBackTarget &&
    activeTab !== "settings" &&
    !legacyToolTabWithOwnHeader &&
    !primaryProjectDomainWithOwnHeader &&
    !inWorkerLiveSession ? (
    <div className="hidden lg:flex h-8 shrink-0 items-center gap-2 px-4 gs-hairline-b bg-[var(--page-canvas,var(--gs-surface))]">
      <button
        type="button"
        data-tauri-drag-region="false"
        data-testid="topbar-back-button"
        aria-label={`返回 ${navigationBackTarget.label}`}
        title={`返回 ${navigationBackTarget.label} (${formatBackShortcut()})`}
        onClick={() => goBackNavigation()}
        className="gs-icon-btn inline-flex h-6 items-center gap-1 rounded-md border border-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-accent-soft))] hover:text-[var(--foreground,var(--gs-text))] transition"
      >
        <StudioIcon name="arrow-left" size="xs" />
        <span>返回 {navigationBackTarget.label}</span>
      </button>
    </div>
  ) : null;

  return (
    <div
      data-testid="app-shell-root"
      data-dock-open={rightDockOpen ? "true" : "false"}
      onTouchStart={(e) => {
        if (typeof window !== "undefined" && window.innerWidth >= 1024) return;
        const t = e.touches[0];
        if (t) {
          mobileEdgeTouchRef.current = { x: t.clientX, y: t.clientY };
        }
      }}
      onTouchEnd={(e) => {
        const start = mobileEdgeTouchRef.current;
        mobileEdgeTouchRef.current = null;
        if (
          !start ||
          (typeof window !== "undefined" && window.innerWidth >= 1024)
        ) {
          return;
        }
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - start.x;
        const dy = Math.abs(t.clientY - start.y);
        if (
          !mobileDrawerOpen &&
          !hasActiveBackOverlay() &&
          start.x <= 36 &&
          dx > 52 &&
          dy < 48
        ) {
          const isDeepMobileView =
            inWorkerLiveSession ||
            activeMobileSubPane === "reader" ||
            activeTab === "settings" ||
            (activeTab !== "global_home" &&
              activeTab !== "global_board" &&
              anyNavigationBackTarget?.trigger === "drill");
          if (isDeepMobileView) {
            void triggerHapticFeedback("light");
            handleUnifiedMobileBack();
          } else {
            setMobileQuotaPopoverOpen(false);
            setMobileTopAccountMenuOpen(false);
            setMobileDrawerOpen(true);
          }
        }
      }}
      className="gs-page h-dvh w-full overflow-hidden flex flex-col"
    >
      {!isMobileViewport && isWindowsElectron ? (
        <div
          data-testid="windows-titlebar"
          data-tauri-drag-region
          className="gs-v2-win-titlebar flex h-[var(--gs-win-caption-h,32px)] pr-[var(--gs-win-caption-w,138px)] w-full shrink-0 items-center gap-1.5 px-3 text-[12px] font-medium text-[var(--muted-foreground)]"
        >
          <StudioIcon name="brand-mark" size="xs" className="gs-brand-mark shrink-0" />
          <span className="truncate">GameStudio</span>
        </div>
      ) : null}

      <div
        data-testid="spatial-shell-v5"
        data-3plus1-shell="true"
        data-col1-mode={col1Mode}
        data-col2-open={col2Open ? "true" : "false"}
        data-col4-open={rightDockOpen ? "true" : "false"}
        data-mac-inset={isMacDesktop ? "true" : "false"}
        className="gs-v5-shell flex min-h-0 min-w-0 flex-1 overflow-hidden"
      >
        {!isMobileViewport ? (
          <div
            data-testid="desktop-sidebar"
            data-v5-sidebar="true"
            data-collapsed={col2Open ? "false" : "true"}
            className="hidden lg:flex shrink-0 min-h-0 overflow-hidden"
          >
            <PrimaryIconRail
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
              onOpenNotifications={() => {
                setAccountMenuOpen(false);
                setQuotaPopoverOpen(false);
                setNotificationCenterOpen(!notificationCenterOpen);
              }}
              unreadNotificationsCount={unreadNotificationsCount}
              notificationAnchorRef={notificationAnchorRef}
              accountMenuOpen={accountMenuOpen}
              setAccountMenuOpen={setAccountMenuOpen}
              accountMenuRef={accountMenuRef}
              quotaPopoverOpen={quotaPopoverOpen}
              setQuotaPopoverOpen={(nextOpen) => {
                if (nextOpen) {
                  if (!subscriptionUsage && !subscriptionUsageLoading) {
                    void refreshSubscriptionUsage(false);
                  }
                }
                setQuotaPopoverOpen(nextOpen);
              }}
              subscriptionUsage={subscriptionUsage}
              subscriptionUsageLoading={subscriptionUsageLoading}
              subscriptionUsageError={subscriptionUsageError}
              onRefreshSubscriptionUsage={refreshSubscriptionUsage}
              onClearQuotaCooldown={async (poolKey) => {
                await api.clearQuotaCooldown(poolKey);
                await refreshSubscriptionUsage(true);
              }}
              roleLabel={roleLabel}
              dismissedDefaultPwdNotice={dismissedDefaultPwdNotice}
              setDismissedDefaultPwdNotice={setDismissedDefaultPwdNotice}
              hasRuntimeDrift={hasRuntimeDrift}
              needsRepoRebuild={needsRepoRebuild}
              needsServerRestart={needsServerRestart}
              canSelfRebuild={canSelfRebuild}
              rebuildingBackendServer={rebuildingBackendServer}
              restartingBackendServer={restartingBackendServer}
              reloadingLatestWeb={reloadingLatestWeb}
              isNativeApp={isNativeApp}
              isLocalDesktopServer={isLocalDesktopServer}
              clientBundleStale={frontendFreshness.clientBundleStale}
              serverWebBuildMismatch={frontendFreshness.serverWebBuildMismatch}
              pendingMigrationsCount={healthz?.pendingMigrationsCount ?? 0}
              onSelfRebuildFromMenu={() => void handleSelfRebuildFromMenu()}
              onRestartServerFromMenu={() => void handleRestartServerFromMenu()}
              onReloadLatestWeb={handleReloadLatestWeb}
              activeProjRunning={topbarRunningCount}
              previewLive={
                rightDockTabs.some((t) => t.kind === "game_preview") ||
                (activeTab === "chat" && projectViewMode === "preview")
              }
            />
            <Col2DomainHost
              settingsSearchQuery={settingsSearchQuery}
              onSettingsSearchQueryChange={setSettingsSearchQuery}
              onOpenCreateGroup={() => setCreateGroupModalOpen(true)}
              onOpenAddMember={(pid) => setAddMemberModalProjectId(pid)}
              onResizeStart={() => {
                setAccountMenuOpen(false);
                setQuotaPopoverOpen(false);
                setIsLeftResizing(true);
              }}
              onResizeEnd={() => setIsLeftResizing(false)}
              isResizing={isLeftResizing}
            />
          </div>
        ) : null}

        {isMobileViewport ? (
        <>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!hideMobileShellHeaderForReportReader && !hideMobileShellHeaderForCommDetail && (
          <MobileShellHeader
            projectHeaderProps={
              showMobileProjectHeader && effectiveProject
                ? {
                    projectName: effectiveProject.name,
                    subtitle: outletMeta.subtitle,
                    mode: mobileMode,
                    onModeChange: (nextMode) => {
                      if (nextMode === "comm") {
                        v3?.enterProjectComm(effectiveProject.id, { navigationMode: "peer" });
                        if (!v3) setProjectViewMode("comm");
                      } else {
                        v3?.enterProjectBoard(effectiveProject.id, { navigationMode: "peer" });
                        if (!v3) setProjectViewMode("overview");
                      }
                    },
                    onOpenDrawer: () => {
                      if (executionDrawerOpen) closeExecutionDrawer();
                      setMobileDrawerOpen(true);
                    },
                    onCreateWorkItem:
                      mobileMode === "board"
                        ? () => requestBoardCreateWorkItem(effectiveProject.id)
                        : undefined,
                    onToggleInspector: () =>
                      toggleExecutionDrawer(undefined, "project"),
                    mobileDrawerOpen,
                    executionDrawerOpen,
                    triageCount: v3?.needsYouCount ?? triageCount,
                    activeWorkersCount: topbarRunningCount,
                    wsStatus,
                    showModeSwitcher: true,
                  }
                : null
            }
            headerProps={{
              mobileMeOpen,
              activeTab,
              projectViewMode,
              settingsSection,
              projectName: isAllProjectsMode ? "全部项目" : (effectiveProject?.name ?? null),
              connectionChannel,
              wsStatus,
              triageCount,
              activeWorkersCount: inStudioGlobalScope
                ? mobileGlobalRunningCount
                : topbarRunningCount,
              mobileDrawerOpen,
              onOpenDrawer: () => {
                if (executionDrawerOpen) {
                  closeExecutionDrawer();
                }
                setMobileDrawerOpen(true);
              },
              executionDrawerOpen,
              onToggleExecutionDrawer: () =>
                toggleExecutionDrawer(
                  undefined,
                  inStudioGlobalScope ? "global_queue" : "project",
                ),
              showPreviewButton:
                activeTab === "chat" &&
                !inStudioGlobalScope &&
                Boolean(effectiveProject) &&
                selectedProjectId !== "all",
              previewActive:
                rightDockOpen && activeRightDockTab?.kind === "game_preview",
              onOpenPreview: effectiveProject
                ? () => {
                    openRightDockPane?.({
                      kind: "game_preview",
                      singletonKey: "game_preview",
                      title: `预览 · ${effectiveProject.name}`,
                      payload: { projectId: effectiveProject.id, mode: null },
                    });
                  }
                : undefined,
              subscriptionUsage,
              subscriptionUsageLoading,
              subscriptionUsageError,
              mobileQuotaPopoverOpen,
              onMobileQuotaOpenChange: (nextOpen) => {
                if (nextOpen && !subscriptionUsage && !subscriptionUsageLoading) {
                  void refreshSubscriptionUsage(false);
                }
                setMobileQuotaPopoverOpen(nextOpen);
              },
              onRefreshSubscriptionUsage: refreshSubscriptionUsage,
              onClearQuotaCooldown: async (poolKey) => {
                await api.clearQuotaCooldown(poolKey);
                await refreshSubscriptionUsage(true);
              },
              onOpenSettings: (section, anchorId) => {
            setMobileMeOpen(false);
            openSettings(section, anchorId);
          },
              displayName: user?.displayName || user?.username || "制作人",
              displayInitial,
              avatarId: user?.avatarId,
              avatarUrl: user?.avatarUrl,
              username: user?.username || "producer",
              roleLabel,
              mustChangePassword: Boolean(user?.mustChangePassword),
              loadingData,
              topAccountMenuOpen: mobileTopAccountMenuOpen,
              onTopAccountMenuOpenChange: setMobileTopAccountMenuOpen,
              onOpenAccountModal: () => setAccountModalOpen(true),
              onRefreshAll: () => void refreshAll(),
              onLogout: () => void logout(),
              canGoBack: Boolean(
                ((activeTab !== "global_home" && activeTab !== "global_board") ||
                  inWorkerLiveSession ||
                  activeMobileSubPane === "reader") &&
                  (canGoBackNavigation ||
                    inWorkerLiveSession ||
                    activeMobileSubPane === "reader" ||
                    (activeTab !== "global_home" && activeTab !== "global_board")),
              ),
              backLabel: anyNavigationBackTarget?.label ?? null,
              onNavigateBack: handleUnifiedMobileBack,
              onReturnGlobalHome: () => {
                setActiveTab("global_home", { navigationMode: "peer" });
                clearNavigationBackTarget();
              },
              inWorkerLiveSession,
              workerRoleLabel: activeWorkerSessionHeader?.roleLabel ?? null,
              workerTaskTitle: activeWorkerSessionHeader?.taskTitle ?? null,
              mobileSubPane: activeMobileSubPane,
              directorMember: effectiveProject
                ? projectOrgSummaryByProject[effectiveProject.id]?.director ?? null
                : null,
              onOpenDirectorProfile:
                effectiveProject && projectOrgSummaryByProject[effectiveProject.id]?.director
                  ? () => {
                      const dir = projectOrgSummaryByProject[effectiveProject.id]?.director;
                      if (!dir) return;
                      openRightDockPane?.({
                        kind: "member_profile",
                        payload: {
                          projectId: effectiveProject.id,
                          memberId: dir.memberId,
                          initialTab: "profile",
                        },
                      });
                    }
                  : undefined,
              onOpenAddMember:
                effectiveProject && orgFeatureFlags?.org_member_templates_v1 !== false
                  ? () => setAddMemberModalProjectId(effectiveProject.id)
                  : undefined,
            }}
          />
          )}

          <ConnectionBanner
            visible={showConnectionSyncBanner}
            serverRestartState={serverRestartState}
            wsStatus={wsStatus}
            syncStatus={syncStatus}
            syncError={syncError}
            staleVersionMessage={
              frontendFreshness.clientBundleStale
                ? "检测到新版界面资源，建议刷新同步以保持状态一致"
                : null
            }
            onOpenRecoveryDialog={() => setRecoveryDialogOpen(true)}
            onRetry={() => void retrySyncNow()}
          />

          <WorkspaceOutlet
            title={outletMeta.title}
            subtitle={outletMeta.subtitle}
            showBackToGlobal={outletMeta.showBackToGlobal}
            onBackToGlobal={() => setActiveTab("global_board")}
            hideHeader={hideOutletHeader}
            titleSlot={
              inWorkerLiveSession && effectiveProject && focusedWorkerSessionJobId ? (
                <WorkerSessionBreadcrumb
                  projectId={effectiveProject.id}
                  projectName={
                    activeWorkerSessionHeader?.projectName ?? effectiveProject.name
                  }
                  jobId={focusedWorkerSessionJobId}
                  taskTitle={
                    activeWorkerSessionHeader?.taskTitle ?? focusedWorkerSessionJobId
                  }
                  roleLabel={activeWorkerSessionHeader?.roleLabel ?? "Worker"}
                  status={activeWorkerSessionHeader?.status ?? "running"}
                  returnView={workerSessionReturnView ?? null}
                  siblingJobs={activeWorkerSessionHeader?.siblingJobs ?? []}
                  workers={activeWorkerSessionHeader?.workers ?? []}
                  selectedAssignmentId={
                    activeWorkerSessionHeader?.selectedAssignmentId ?? null
                  }
                  onNavigateProject={() =>
                    openProjectView(
                      effectiveProject.id,
                      resolveWorkerBreadcrumbTarget(
                        "project",
                        workerSessionReturnView ?? null,
                      ),
                      { navigationMode: "peer" },
                    )
                  }
                  onNavigateTask={() =>
                    openProjectView(
                      effectiveProject.id,
                      resolveWorkerBreadcrumbTarget(
                        "task",
                        workerSessionReturnView ?? null,
                      ),
                      { navigationMode: "peer" },
                    )
                  }
                  onSwitchSiblingJob={(nextJobId) =>
                    openWorkerLiveSession?.(nextJobId, {
                      projectId: effectiveProject.id,
                      returnView: workerSessionReturnView ?? "board",
                      replace: true,
                      target: "center",
                    })
                  }
                  onSelectAssignment={(assignmentId) =>
                    activeWorkerSessionHeader?.actionsRef.current.onSelectAssignment(
                      assignmentId,
                    )
                  }
                />
              ) : undefined
            }
            actions={
              inWorkerLiveSession && effectiveProject ? (
                <div className="flex items-center gap-1.5">
                  {activeWorkerSessionHeader?.canStop ? (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="worker-topbar-stop"
                      disabled={activeWorkerSessionHeader.busyAction}
                      onClick={() =>
                        void activeWorkerSessionHeader.actionsRef.current.onStop?.()
                      }
                      className="gs-btn-danger inline-flex h-[28px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium disabled:opacity-50"
                    >
                      <StudioIcon name="stop" size="xs" />
                      <span>停止</span>
                    </button>
                  ) : null}
                  {!activeWorkerSessionHeader?.canStop &&
                  activeWorkerSessionHeader?.canRetry ? (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="worker-topbar-retry"
                      disabled={activeWorkerSessionHeader.busyAction}
                      onClick={() =>
                        void activeWorkerSessionHeader.actionsRef.current.onRetry?.()
                      }
                      className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="retry" size="xs" />
                      <span>增量续跑</span>
                    </button>
                  ) : null}
                  <IconActionButton
                    icon="panel-right-open"
                    size="md"
                    label="停靠右侧栏"
                    tooltip="将实时会话停靠至右侧栏，与总控对话或看板并排对照"
                    testId="worker-canvas-dock-right"
                    data-tauri-drag-region="false"
                    onClick={() => {
                      if (
                        activeWorkerSessionHeader?.actionsRef.current.onDockRight
                      ) {
                        activeWorkerSessionHeader.actionsRef.current.onDockRight();
                      } else {
                        closeWorkerLiveSession?.();
                        openExecutionDrawer(
                          "workers",
                          focusedWorkerSessionJobId,
                          null,
                        );
                      }
                    }}
                  />
                </div>
              ) : outletMeta.showCreateAction ? (
                <button
                  type="button"
                  data-testid="workspace-header-new-project"
                  onClick={() => openCreateProjectModal("idea")}
                  className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-md px-2.5 text-xs font-medium transition"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>新建项目</span>
                </button>
              ) : undefined
            }
          >
            <main
              className={
                isEdgeToEdgeMain
                  ? "gs-main-canvas flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden p-0"
                  : "gs-main-canvas flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane p-3 sm:p-6 pb-[max(2rem,env(safe-area-inset-bottom,0px))]"
              }
            >
              <div
                key={isAllProjectsMode ? `all:${effectiveAllProjectsDomain}` : activeTab}
                data-testid="main-view-stage"
                data-view-key={isAllProjectsMode ? `all:${effectiveAllProjectsDomain}` : activeTab}
                className={
                  isEdgeToEdgeMain
                    ? "gs-view-enter flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
                    : "gs-view-enter min-w-0"
                }
              >
                <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
                  {renderMainView()}
                </Suspense>
              </div>
            </main>
          </WorkspaceOutlet>
        </div>
        <RightDockHost />
        </>
        ) : (
        <Col2RestoreSlotProvider>
        <HeaderUtilityClusterProvider>
        <AppShellCard
          isWindowsElectron={isWindowsElectron}
          rightDock={<RightDockHost inShellCard />}
        >
          <Col2RestoreFallbackMarker className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {desktopBackButton}

          <ConnectionBanner
            visible={showConnectionSyncBanner}
            serverRestartState={serverRestartState}
            wsStatus={wsStatus}
            syncStatus={syncStatus}
            syncError={syncError}
            staleVersionMessage={
              frontendFreshness.clientBundleStale
                ? "检测到新版界面资源，建议刷新同步以保持状态一致"
                : null
            }
            onOpenRecoveryDialog={() => setRecoveryDialogOpen(true)}
            onRetry={() => void retrySyncNow()}
          />

          <WorkspaceOutlet
            title={outletMeta.title}
            subtitle={outletMeta.subtitle}
            showBackToGlobal={outletMeta.showBackToGlobal}
            onBackToGlobal={() => setActiveTab("global_board")}
            hideHeader={hideOutletHeader}
            titleSlot={
              inWorkerLiveSession && effectiveProject && focusedWorkerSessionJobId ? (
                <WorkerSessionBreadcrumb
                  projectId={effectiveProject.id}
                  projectName={
                    activeWorkerSessionHeader?.projectName ?? effectiveProject.name
                  }
                  jobId={focusedWorkerSessionJobId}
                  taskTitle={
                    activeWorkerSessionHeader?.taskTitle ?? focusedWorkerSessionJobId
                  }
                  roleLabel={activeWorkerSessionHeader?.roleLabel ?? "Worker"}
                  status={activeWorkerSessionHeader?.status ?? "running"}
                  returnView={workerSessionReturnView ?? null}
                  siblingJobs={activeWorkerSessionHeader?.siblingJobs ?? []}
                  workers={activeWorkerSessionHeader?.workers ?? []}
                  selectedAssignmentId={
                    activeWorkerSessionHeader?.selectedAssignmentId ?? null
                  }
                  onNavigateProject={() =>
                    openProjectView(
                      effectiveProject.id,
                      resolveWorkerBreadcrumbTarget(
                        "project",
                        workerSessionReturnView ?? null,
                      ),
                      { navigationMode: "peer" },
                    )
                  }
                  onNavigateTask={() =>
                    openProjectView(
                      effectiveProject.id,
                      resolveWorkerBreadcrumbTarget(
                        "task",
                        workerSessionReturnView ?? null,
                      ),
                      { navigationMode: "peer" },
                    )
                  }
                  onSwitchSiblingJob={(nextJobId) =>
                    openWorkerLiveSession?.(nextJobId, {
                      projectId: effectiveProject.id,
                      returnView: workerSessionReturnView ?? "board",
                      replace: true,
                      target: "center",
                    })
                  }
                  onSelectAssignment={(assignmentId) =>
                    activeWorkerSessionHeader?.actionsRef.current.onSelectAssignment(
                      assignmentId,
                    )
                  }
                />
              ) : undefined
            }
            actions={
              inWorkerLiveSession && effectiveProject ? (
                <div className="flex items-center gap-1.5">
                  {activeWorkerSessionHeader?.canStop ? (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="worker-topbar-stop"
                      disabled={activeWorkerSessionHeader.busyAction}
                      onClick={() =>
                        void activeWorkerSessionHeader.actionsRef.current.onStop?.()
                      }
                      className="gs-btn-danger inline-flex h-[28px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium disabled:opacity-50"
                    >
                      <StudioIcon name="stop" size="xs" />
                      <span>停止</span>
                    </button>
                  ) : null}
                  {!activeWorkerSessionHeader?.canStop &&
                  activeWorkerSessionHeader?.canRetry ? (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="worker-topbar-retry"
                      disabled={activeWorkerSessionHeader.busyAction}
                      onClick={() =>
                        void activeWorkerSessionHeader.actionsRef.current.onRetry?.()
                      }
                      className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="retry" size="xs" />
                      <span>增量续跑</span>
                    </button>
                  ) : null}
                  <IconActionButton
                    icon="panel-right-open"
                    size="md"
                    label="停靠右侧栏"
                    tooltip="将实时会话停靠至右侧栏，与总控对话或看板并排对照"
                    testId="worker-canvas-dock-right"
                    data-tauri-drag-region="false"
                    onClick={() => {
                      if (
                        activeWorkerSessionHeader?.actionsRef.current.onDockRight
                      ) {
                        activeWorkerSessionHeader.actionsRef.current.onDockRight();
                      } else {
                        closeWorkerLiveSession?.();
                        openExecutionDrawer(
                          "workers",
                          focusedWorkerSessionJobId,
                          null,
                        );
                      }
                    }}
                  />
                </div>
              ) : outletMeta.showCreateAction ? (
                <button
                  type="button"
                  data-testid="workspace-header-new-project"
                  onClick={() => openCreateProjectModal("idea")}
                  className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-md px-2.5 text-xs font-medium transition"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>新建项目</span>
                </button>
              ) : undefined
            }
          >
            <main
              className={
                isEdgeToEdgeMain
                  ? "gs-main-canvas flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden p-0"
                  : "gs-main-canvas flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane p-3 sm:p-6 pb-[max(2rem,env(safe-area-inset-bottom,0px))]"
              }
            >
              <div
                key={isAllProjectsMode ? `all:${effectiveAllProjectsDomain}` : activeTab}
                data-testid="main-view-stage"
                data-view-key={isAllProjectsMode ? `all:${effectiveAllProjectsDomain}` : activeTab}
                className={
                  isEdgeToEdgeMain
                    ? "gs-view-enter flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
                    : "gs-view-enter min-w-0"
                }
              >
                <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
                  {renderMainView()}
                </Suspense>
              </div>
            </main>
          </WorkspaceOutlet>
          <div className="pointer-events-none absolute top-0 left-2 z-20 hidden lg:flex h-[48px] items-center">
            <Col2RestoreTrigger
              slotMode="shell-fallback"
              className="pointer-events-auto"
            />
          </div>
          <div className="gs-v3-shell-utility-fallback pointer-events-none absolute top-0 right-3 z-20 hidden lg:flex h-[48px] items-center">
            <RightDockUtilityCluster
              slotMode="shell-fallback"
              className="pointer-events-auto"
            />
          </div>
          </Col2RestoreFallbackMarker>
        </AppShellCard>
        </HeaderUtilityClusterProvider>
        </Col2RestoreSlotProvider>
        )}
      </div>

      {isMobileViewport ? (
        <MobileTabBar
          activeTab={activeMobileRootTab}
          needsYouCount={v3?.needsYouCount ?? triageCount}
          runningAgentsCount={mobileGlobalRunningCount}
          serverVersion={healthz?.serverVersion ?? null}
          wsStatus={wsStatus}
          onSelectTab={handleSelectMobileRootTab}
          usage={subscriptionUsage}
          usageLoading={subscriptionUsageLoading}
          usageError={subscriptionUsageError}
          quotaOpen={quotaPopoverOpen}
          suppressHover={accountMenuOpen || mobileTopAccountMenuOpen || mobileDrawerOpen}
          onQuotaOpenChange={(nextOpen) => {
            if (nextOpen) {
              setAccountMenuOpen(false);
              setMobileTopAccountMenuOpen(false);
              if (!subscriptionUsage && !subscriptionUsageLoading) {
                void refreshSubscriptionUsage(false);
              }
            }
            setQuotaPopoverOpen(nextOpen);
          }}
          onRefreshUsage={refreshSubscriptionUsage}
          onClearCooldown={async (poolKey) => {
            await api.clearQuotaCooldown(poolKey);
            await refreshSubscriptionUsage(true);
          }}
          onOpenQuotaSettings={() => {
            setMobileMeOpen(false);
            openSettings("quotas", "subscription-quota-config");
          }}
        />
      ) : null}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
          />
        </Suspense>
      )}

      {notificationCenterOpen && (
        <Suspense fallback={null}>
          <NotificationCenter
            open={notificationCenterOpen}
            anchorRef={notificationAnchorRef}
            onClose={() => setNotificationCenterOpen(false)}
            onOpenNeedsYouDock={() => {
              openRightDockPane?.({
                kind: "needs_you_queue",
                title: "待我拍板",
                payload: {},
              });
            }}
          />
        </Suspense>
      )}

      {recoveryDialogOpen && (
        <Suspense fallback={null}>
          <StaleServerRecoveryDialog
            open={recoveryDialogOpen}
            mode={
              frontendFreshness.clientBundleStale || desktopServerVersionLagging
                ? "stale_server"
                : "disconnected"
            }
            clientBuild={getClientWebBuildId()}
            serverBuild={frontendFreshness.latestWebBuildId ?? null}
            clientVersion={desktopAppVersion}
            serverVersion={healthz?.serverVersion ?? null}
            reason={syncError || serverRestartState.message || null}
            activeTasksCount={serverRestartState.activeTasksCount}
            canRestartServer={isLocalDesktopServer || can("governance_manage")}
            busy={reloadingLatestWeb || restartingBackendServer}
            onPrimaryAction={() => {
              if (frontendFreshness.clientBundleStale || desktopServerVersionLagging) {
                handleReloadLatestWeb();
              } else {
                void retrySyncNow();
                setRecoveryDialogOpen(false);
              }
            }}
            onRestartServer={() => {
              void handleRestartServerFromMenu();
              setRecoveryDialogOpen(false);
            }}
            onDismiss={() => setRecoveryDialogOpen(false)}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingWizard />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <CreateProjectModal />
      </Suspense>
      {createGroupModalOpen && effectiveProject ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={createGroupModalOpen}
            projectId={effectiveProject.id}
            members={projectOrgSummaryByProject[effectiveProject.id]?.members ?? []}
            onClose={() => setCreateGroupModalOpen(false)}
            onCreated={(thread) => {
              if (v3) {
                v3.enterProjectComm(effectiveProject.id, {
                  navigationMode: "peer",
                  selection: { kind: "group", threadId: thread.id },
                });
              } else {
                openProjectView(effectiveProject.id, "comm", {
                  navigationMode: "peer",
                });
              }
            }}
          />
        </Suspense>
      ) : null}
      {addMemberModalProjectId && (
        <Suspense fallback={null}>
          <AddMemberModal
            open={Boolean(addMemberModalProjectId)}
            projectId={addMemberModalProjectId}
            projectName={projects.find((p) => p.id === addMemberModalProjectId)?.name}
            existingMembers={projectOrgSummaryByProject[addMemberModalProjectId]?.members ?? []}
            onClose={() => setAddMemberModalProjectId(null)}
          />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <AccountSecurityModal />
      </Suspense>
      <Suspense fallback={null}>
        <LaunchWorkflowModal />
      </Suspense>
      <LanPairingApprovalToast />
      <NativeUpdateToast serverVersion={healthz?.serverVersion ?? null} />
      {showFrontendUpdateToast && (
        <ToastStackPortal>
          <div
            data-testid="frontend-update-toast"
            role="status"
            aria-live="polite"
            className="gs-v3-toast-card gs-floating flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs"
          >
            <StudioIcon name="sparkles" size="sm" tone="muted" />
            <span className="text-[var(--gs-text)]">检测到新版界面与图标资源，刷新即可生效</span>
            <button
              type="button"
              data-testid="frontend-update-reload-btn"
              disabled={reloadingLatestWeb}
              onClick={handleReloadLatestWeb}
              className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={reloadingLatestWeb} />
              <span>立即刷新</span>
            </button>
            <button
              type="button"
              aria-label="稍后提醒"
              onClick={() => setDismissedUpdateBuildId(frontendFreshness.latestWebBuildId)}
              className="gs-icon-btn rounded-md p-1 text-[var(--gs-text-muted)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        </ToastStackPortal>
      )}

      <MobileShellOverlays
        exitHintVisible={mobileExitHintVisible}
        drawerProps={{
          open: mobileDrawerOpen,
          onClose: () => {
            setMobileDrawerAccountMenuOpen(false);
            setMobileDrawerQuotaPopoverOpen(false);
            setMobileDrawerOpen(false);
          },
          activeTab,
          projectViewMode,
          effectiveProjectId,
          projects,
          overviewByProjectId,
          dagByProject,
          knowledgeCountByProject,
          triageCount,
          globalRunningCount: mobileGlobalRunningCount,
          connectionLabel: mobileConnectionLabel,
          canManageProjects: can("project_manage"),
          refreshingRuntime,
          isProjectOutcomeUnread,
          isProjectSubviewUnread,
          markProjectOutcomeSeen,
          markProjectSubviewSeen,
          onOpenGlobalHome: () => {
            setMobileMeOpen(false);
            setActiveTab("global_board", { navigationMode: "peer" });
            clearNavigationBackTarget();
          },
          onSelectGlobalTab: (tab) => {
            setMobileMeOpen(false);
            setActiveTab(tab, { navigationMode: "peer" });
            clearNavigationBackTarget();
          },
          showMemberTemplates: orgFeatureFlags?.org_member_templates_v1 !== false,
          onOpenMemberTemplates:
            orgFeatureFlags?.org_member_templates_v1 !== false
              ? () => {
                  setMobileMeOpen(false);
                  setActiveTab("member_templates", { navigationMode: "peer" });
                  clearNavigationBackTarget();
                }
              : undefined,
          orgSummaryByProject: projectOrgSummaryByProject,
          onSelectProjectChat: (projectId) => {
            setMobileMeOpen(false);
            if (v3) {
              v3.enterProjectBoard(projectId, { navigationMode: "peer", view: "overview" });
            } else {
              openProjectView(projectId, "overview", { navigationMode: "peer" });
            }
          },
          onOpenProjectView: (projectId, mode) => {
            setMobileMeOpen(false);
            openProjectView(projectId, mode);
          },
          onRefreshRuntime: () => void handleRefreshRuntime(),
          onCreateProject: () => openCreateProjectModal("idea"),
          displayName: user?.displayName || user?.username || "制作人",
          displayInitial,
          avatarId: user?.avatarId,
          avatarUrl: user?.avatarUrl,
          username: user?.username || "producer",
          roleLabel,
          mustChangePassword: Boolean(user?.mustChangePassword),
          loadingData,
          accountMenuOpen: mobileDrawerAccountMenuOpen,
          onAccountMenuOpenChange: setMobileDrawerAccountMenuOpen,
          quotaPopoverOpen: mobileDrawerQuotaPopoverOpen,
          onQuotaPopoverOpenChange: setMobileDrawerQuotaPopoverOpen,
          subscriptionUsage,
          subscriptionUsageLoading,
          subscriptionUsageError,
          onRefreshSubscriptionUsage: refreshSubscriptionUsage,
          onClearQuotaCooldown: async (poolKey) => {
            await api.clearQuotaCooldown(poolKey);
            await refreshSubscriptionUsage(true);
          },
          onOpenSettings: (section, anchorId) => {
            setMobileMeOpen(false);
            openSettings(section, anchorId);
          },
          onOpenAccountModal: () => setAccountModalOpen(true),
          onRefreshAll: () => void refreshAll(),
          onReloadClientUi: handleReloadLatestWeb,
          onRestartServer:
            isLocalDesktopServer || can("governance_manage")
              ? () => void handleRestartServerFromMenu()
              : undefined,
          restartingServer:
            restartingBackendServer || serverRestartState.phase === "restarting",
          onLogout: () => void logout(),
        }}
      />
    </div>
  );
}
