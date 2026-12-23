import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { StudioIcon } from "./icons";
import { BottomStatusBar } from "./BottomStatusBar";
import { UserAvatar } from "./UserAvatar";
import { MemberAvatar } from "./MemberAvatar";
import { AddMemberModal } from "./team/AddMemberModal";
import { PanelResizeHandle } from "./ui/PanelResizeHandle";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { resolveProjectDispatchSignal } from "../lib/status-signals";
import { api } from "../lib/api";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
} from "../lib/back-overlay-registry";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import {
  formatMobileConnectionLabel,
  resolveMobileBackAction,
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
  isNativeAppRuntime,
  isWindowsElectronRuntime,
  minimizeOrExitMobileApp,
  subscribeCapacitorBackButton,
  subscribeMobileKeyboard,
  triggerHapticFeedback,
  type GsDesktopBridge,
} from "../lib/runtime";
import { syncElectronBrowserBridge } from "../lib/plugins/browser/electron-bridge";
import { compareSemver, isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import {
  buildGamePreviewHref,
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  useStudioToolPlugins,
} from "../lib/plugins";
import {
  useOptionalRightDockActions,
} from "../lib/right-dock";
import {
  ensureBuiltinRightDockPanesRegistered,
  RightDockHost,
  RightDockUtilityRail,
} from "./right-dock";
import { SETTINGS_SECTION_LABELS } from "../lib/settings-catalog";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  useStudio,
  type ProjectViewMode,
  type StudioTab,
} from "../lib/store";
import {
  evaluateFrontendFreshness,
  getClientWebBuildId,
} from "../lib/web-build";
import { AccountSecurityModal } from "./AccountSecurityModal";
import { CreateProjectModal } from "./CreateProjectModal";
import { DashboardView } from "./DashboardView";
import { InboxView } from "./InboxView";
import { LanPairingApprovalToast } from "./LanPairingApprovalToast";
import { MobileAppHeader } from "./MobileAppHeader";
import { MobileGlobalHomeView } from "./MobileGlobalHomeView";
import { MobileNavDrawer } from "./MobileNavDrawer";
import { NativeUpdateToast } from "./NativeUpdateToast";
import { ProjectDispatcherChatView } from "./ProjectDispatcherChatView";
import { StudioGlobalBoardView } from "./StudioGlobalBoardView";
import { StudioGlobalDispatcherChatView } from "./StudioGlobalDispatcherChatView";
import { WorkerSessionBreadcrumb } from "./WorkerSessionBreadcrumb";

ensureBuiltinRightDockPanesRegistered();
import { resolveWorkerBreadcrumbTarget } from "../lib/worker-session-breadcrumb";
import { lazyWithRetry } from "../lib/lazy-with-retry";

const importBoardView = () =>
  import("./BoardView").then((m) => ({ default: m.BoardView }));
const importQuickTriageView = () =>
  import("./QuickTriageView").then((m) => ({ default: m.QuickTriageView }));
const importStudioSettingsView = () =>
  import("./StudioSettingsView").then((m) => ({
    default: m.StudioSettingsView,
  }));

const BoardView = lazyWithRetry(importBoardView);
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

function ToolPluginSidebarEntries({
  studioPlugins,
  activePluginDockId,
  onTogglePluginDock,
}: {
  studioPlugins: ReadonlyArray<import("@gamestudio/protocol").StudioPluginRecord>;
  activePluginDockId: string | null;
  onTogglePluginDock: (pluginId: string) => void;
}) {
  useStudioToolPlugins(defaultStudioToolPluginRegistry);
  const activeEntries = resolveActiveToolPlugins(
    defaultStudioToolPluginRegistry,
    studioPlugins,
  ).filter((entry) => Boolean(entry.plugin.sidebarNav));

  if (activeEntries.length === 0) return null;

  return (
    <>
      {activeEntries.map(({ plugin }) => {
        const nav = plugin.sidebarNav!;
        const isActive = activePluginDockId === plugin.id;
        return (
          <button
            key={plugin.id}
            type="button"
            data-testid={nav.testId}
            data-active={isActive ? "true" : "false"}
            onClick={() => onTogglePluginDock(plugin.id)}
            title={nav.title}
            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
          >
            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              <StudioIcon
                name={nav.icon}
                size="md"
                weight={isActive ? "bold" : "regular"}
                tone={isActive ? "primary" : "muted"}
              />
              <span className="truncate">{nav.label}</span>
            </span>
            {nav.badge && (
              <span className="text-[10px] gs-text-muted shrink-0">{nav.badge}</span>
            )}
          </button>
        );
      })}
    </>
  );
}

const TAB_TITLES: Readonly<Record<StudioTab, string>> = {
  chat: "项目总控对话",
  global_home: "全局中心",
  global_board: "项目总览",
  global_chat: "通用调度",
  triage: "待我拍板",
  settings: "设置",
  dashboard: "游戏大厅",
  studio: "创作工作台",
  inbox: "待我拍板",
  discussions: "方案讨论室",
  board: "研发看板 & DAG",
  chats: "AI 执行会话",
  capabilities: "通用能力库",
  member_templates: "机器人模板",
  workflows: "工作流编排",
  users: "账号与权限中心",
  nodes: "本机算力与治理",
};

const PROJECT_SUBVIEW_LABELS: Readonly<Record<ProjectViewMode, string>> = {
  chat: "总控对话",
  board: "任务看板",
  reports: "任务报告",
  knowledge: "Wiki",
  skills: "项目能力",
  preview: "预览",
  team: "团队与机器人",
};

export function AppShell() {
  const {
    user,
    can,
    orgFeatureFlags,
    orgMembersVersionByProject,
    wsStatus,
    connectionChannel,
    proMode,
    activeTab,
    setActiveTab,
    settingsSection,
    governanceSection,
    navigateGovernance,
    selectedProjectId,
    setSelectedProjectId,
    projects,
    dagByProject,
    inbox,
    chats,
    discussions,
    skills,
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
    globalBoardVersion,
    bumpGlobalDispatchVersion,
    markDecisionResolved,
    projectViewMode,
    setProjectViewMode,
    knowledgeMobilePane,
    reportsMobilePane,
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
    isGlobalOutcomeUnread,
    markProjectOutcomeSeen,
    rightDockOpen = false,
    activeRightDockTab = null,
    rightDockTabs = [],
    openRightDockPane,
    executionDrawerOpen,
    selectedExecutionDiffFilePath,
    clearReportFileDiff,
    openExecutionDrawer,
    toggleExecutionDrawer,
    closeExecutionDrawer,
    activePluginDock,
    togglePluginDock,
    studioPlugins,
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
    openProjectChat,
    openProjectView,
    openGameStudio,
    logout,
    leftSidebarCollapsed,
    setLeftSidebarCollapsed,
    effectiveLeftSidebarWidth,
    leftSidebarMaxAllowed,
    setLeftSidebarWidth,
    resetLeftSidebarWidth,
  } = useStudio();
  const rightDockActions = useOptionalRightDockActions();
  const openExternalLink = rightDockActions?.openExternalLink;

  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [refreshingRuntime, setRefreshingRuntime] = useState(false);
  const [isLeftResizing, setIsLeftResizing] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [quotaPopoverOpen, setQuotaPopoverOpen] = useState(false);
  const [mobileQuotaPopoverOpen, setMobileQuotaPopoverOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileDrawerAccountMenuOpen, setMobileDrawerAccountMenuOpen] = useState(false);
  const [mobileDrawerQuotaPopoverOpen, setMobileDrawerQuotaPopoverOpen] = useState(false);
  const [mobileTopAccountMenuOpen, setMobileTopAccountMenuOpen] = useState(false);
  const [mobileExitHintVisible, setMobileExitHintVisible] = useState(false);
  const lastRootBackAtRef = useRef<number>(0);
  const mobileExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobileEdgeTouchRef = useRef<{ x: number; y: number } | null>(null);
  const [dismissedUpdateBuildId, setDismissedUpdateBuildId] = useState<string | null>(null);
  const [dismissedDefaultPwdNotice, setDismissedDefaultPwdNotice] = useState(false);
  const [reloadingLatestWeb, setReloadingLatestWeb] = useState(false);
  const [restartingBackendServer, setRestartingBackendServer] = useState(false);
  const [rebuildingBackendServer, setRebuildingBackendServer] = useState(false);
  const [desktopAppVersion, setDesktopAppVersion] = useState<string | null>(null);
  const [projectSearchQuery, setProjectSearchQuery] = useState("");
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem("gamestudio_pinned_projects");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [archivedProjectIds, setArchivedProjectIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem("gamestudio_archived_projects");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});

  const togglePinProject = (pid: string) => {
    setPinnedProjectIds((prev) => {
      const next = prev.includes(pid)
        ? prev.filter((id) => id !== pid)
        : [pid, ...prev];
      try {
        window.localStorage.setItem("gamestudio_pinned_projects", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleArchiveProject = (pid: string) => {
    setArchivedProjectIds((prev) => {
      const next = prev.includes(pid)
        ? prev.filter((id) => id !== pid)
        : [...prev, pid];
      try {
        window.localStorage.setItem("gamestudio_archived_projects", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: sidebarNavScrollRef } = useScrollFeather<HTMLElement>();
  const hasEverConnectedWsRef = useRef(false);
  if (wsStatus === "connected") {
    hasEverConnectedWsRef.current = true;
  }
  const showConnectionSyncBanner =
    serverRestartState.phase !== "idle" ||
    syncStatus === "error" ||
    (hasEverConnectedWsRef.current && wsStatus !== "connected");
  const isMacDesktop = isMacDesktopPlatform();
  const isWindowsElectron = isWindowsElectronRuntime();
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
  const accountMenuPresence = useAnimatedPresence(
    accountMenuOpen && !leftSidebarCollapsed,
    MOTION_DURATIONS.fast,
  );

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

  const prevAccordionProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!effectiveProjectId) {
      return;
    }
    const switched =
      prevAccordionProjectIdRef.current !== null &&
      prevAccordionProjectIdRef.current !== effectiveProjectId;
    prevAccordionProjectIdRef.current = effectiveProjectId;
    setExpandedProjects((prev) => {
      if (switched) {
        return { [effectiveProjectId]: true };
      }
      return prev[effectiveProjectId] ? prev : { ...prev, [effectiveProjectId]: true };
    });
  }, [effectiveProjectId]);

  useEffect(() => {
    return subscribeMobileKeyboard(() => undefined);
  }, []);

  const activeMobileSubPane: "list" | "reader" =
    activeTab === "chat"
      ? projectViewMode === "knowledge"
        ? knowledgeMobilePane
        : projectViewMode === "reports"
          ? reportsMobilePane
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
    canGoBackNavigation,
    activeTab,
    projectViewMode,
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
    canGoBackNavigation,
    activeTab,
    projectViewMode,
  };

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
        setProjectViewMode("chat");
        break;
      case "return_global_home":
        setActiveTab("global_home", { navigationMode: "peer" });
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
        event.key === "."
      ) {
        const cur = backStateRef.current;
        const inGlobalNav =
          cur.activeTab === "global_board" || cur.activeTab === "global_chat";
        if (
          inGlobalNav ||
          cur.executionDrawerOpen ||
          (rightDockTabs?.length ?? 0) > 0 ||
          (effectiveProjectId && cur.activeTab === "chat")
        ) {
          event.preventDefault();
          toggleExecutionDrawer(
            undefined,
            inGlobalNav ? "global_queue" : "project",
          );
        }
      } else if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        setLeftSidebarCollapsed((prev) => {
          const next = !prev;
          if (next) {
            setAccountMenuOpen(false);
            setQuotaPopoverOpen(false);
          }
          return next;
        });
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
        if (
          cur.executionDrawerOpen &&
          !cur.mobileDrawerOpen &&
          !cur.mobileTopAccountMenuOpen &&
          !cur.mobileDrawerAccountMenuOpen &&
          !cur.accountMenuOpen &&
          !cur.quotaPopoverOpen &&
          !cur.mobileQuotaPopoverOpen &&
          !cur.createProjectModalOpen &&
          !cur.accountModalOpen
        ) {
          event.preventDefault();
          closeExecutionDrawer();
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
    effectiveProjectId,
    goBackNavigation,
    rightDockTabs?.length,
    goForwardNavigation,
    setLeftSidebarCollapsed,
    toggleExecutionDrawer,
  ]);

  const inboxCount = inbox.blockers.length + inbox.gates.length;
  const triageCount =
    dispatchOverview.pendingDecisions.length +
    (dispatchOverview.pendingEvolutionCount ?? 0) +
    inboxCount;
  const openDiscCount = discussions.filter((d) => d.status === "open").length;
  const activeChatsCount = chats.filter(
    (c) =>
      c.latestRun &&
      (c.latestRun.status === "running" ||
        c.latestRun.status === "starting" ||
        c.latestRun.status === "waiting_input" ||
        c.latestRun.status === "waiting_reply"),
  ).length;
  const chatBadgeCount =
    activeChatsCount > 0 ? activeChatsCount : chats.length;
  const studioSkillsCount = skills.filter((sk) => sk.scope === "studio").length;

  const overviewByProjectId = new Map(
    dispatchOverview.projects.map((item) => [item.projectId, item]),
  );

  const duplicateProjectNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of projects) {
      const key = p.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [key, count] of counts.entries()) {
      if (count > 1) dups.add(key);
    }
    return dups;
  }, [projects]);

  const { visibleSidebarProjects, archivedSidebarProjects } = useMemo(() => {
    const q = projectSearchQuery.trim().toLowerCase();
    const pinnedSet = new Set(pinnedProjectIds);
    const archivedSet = new Set(archivedProjectIds);
    const matchesQuery = (p: (typeof projects)[number]) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.engineType.toLowerCase().includes(q)
      );
    };
    const activeList = projects
      .filter((p) => !archivedSet.has(p.id) || p.id === effectiveProjectId)
      .filter(matchesQuery)
      .sort((a, b) => {
        const aPin = pinnedSet.has(a.id) ? 1 : 0;
        const bPin = pinnedSet.has(b.id) ? 1 : 0;
        if (bPin !== aPin) return bPin - aPin;
        return 0;
      });
    const archivedList = projects
      .filter((p) => archivedSet.has(p.id) && p.id !== effectiveProjectId)
      .filter(matchesQuery);
    return {
      visibleSidebarProjects: activeList,
      archivedSidebarProjects: archivedList,
    };
  }, [
    projects,
    projectSearchQuery,
    pinnedProjectIds,
    archivedProjectIds,
    effectiveProjectId,
  ]);

  const activeOverview = effectiveProject
    ? overviewByProjectId.get(effectiveProject.id)
    : undefined;
  const activeProjectDags = effectiveProject
    ? dagByProject[effectiveProject.id]?.tasks ?? []
    : [];
  const topbarTotalTasks =
    (activeOverview?.totalJobsCount ?? 0) + activeProjectDags.length;
  const topbarDoneTasks =
    (activeOverview?.doneJobsCount ?? 0) +
    activeProjectDags.filter(
      (t) => t.status === "done" || t.status === "cancelled",
    ).length;
  const topbarActiveCount =
    (activeOverview?.activeWorkersCount ?? 0) +
    activeProjectDags.filter(
      (t) => t.status === "in_progress" || t.status === "queued",
    ).length;
  const topbarRunningCount =
    (activeOverview?.runningCount ?? activeOverview?.activeWorkersCount ?? 0) +
    activeProjectDags.filter((t) => t.status === "in_progress").length;
  const topbarActiveSignal = effectiveProject
    ? resolveProjectDispatchSignal({
        threadStatus: activeOverview?.status,
        projectStatus: effectiveProject.status,
        pendingDecisionCount: activeOverview?.pendingDecisionCount,
      })
    : null;
  const showTopbarActiveStatus = Boolean(
    topbarActiveSignal &&
      (topbarActiveSignal.kind === "in_progress" ||
        topbarActiveSignal.kind === "attention" ||
        topbarActiveSignal.kind === "blocked_error"),
  );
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

  const renderMainView = () => {
    switch (activeTab) {
      case "chat":
        return <ProjectDispatcherChatView />;
      case "global_home":
        return (
          <MobileGlobalHomeView
            projects={projects}
            dispatchOverview={dispatchOverview}
            inbox={inbox}
            studioSkillsCount={studioSkillsCount}
            globalBoardVersion={globalBoardVersion}
            globalThreadBusy={globalThreadBusy}
            onOpenDrawer={() => {
              setMobileQuotaPopoverOpen(false);
              setMobileTopAccountMenuOpen(false);
              setMobileDrawerOpen(true);
            }}
            onSetActiveTab={(tab) => setActiveTab(tab, { navigationMode: "drill" })}
            onOpenSettings={openSettings}
            onOpenProjectView={(projectId, mode) =>
              openProjectView(projectId, mode, { navigationMode: "drill" })
            }
            onInspectTask={(task) => {
              markProjectOutcomeSeen?.(task.projectId);
              openExecutionDrawer(
                "report",
                task.id,
                null,
                task.projectId,
                "project",
              );
            }}
            onBumpGlobalDispatchVersion={bumpGlobalDispatchVersion}
            onMarkDecisionResolved={markDecisionResolved}
            onRefreshRuntimeAndDispatch={refreshRuntimeAndDispatch}
          />
        );
      case "global_board":
        return <StudioGlobalBoardView />;
      case "global_chat":
        return <StudioGlobalDispatcherChatView />;
      case "triage":
        return <QuickTriageView />;
      case "settings":
        return <StudioSettingsView />;
      case "dashboard":
        return <DashboardView />;
      case "studio":
        return <GameCreatorStudioView />;
      case "inbox":
        return <InboxView />;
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

  const showAdvancedMenu = proMode || workshopOpen;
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
  const globalActiveAndAttentionCount = useMemo(
    () =>
      dispatchOverview.projects.reduce(
        (acc, p) => acc + p.activeWorkersCount + p.pendingDecisionCount,
        0,
      ),
    [dispatchOverview.projects],
  );
  const globalChatSignal = resolveProjectDispatchSignal({
    threadStatus: dispatchOverview.globalThread?.status,
    pendingDecisionCount: dispatchOverview.globalThread?.pendingDecisionCount,
    hasUnreadCompletion: isGlobalOutcomeUnread,
  });
  const globalThreadBusy =
    globalChatSignal.kind === "in_progress" ||
    globalChatSignal.kind === "attention" ||
    globalChatSignal.kind === "blocked_error";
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

  return (
    <div
      data-testid="app-shell-root"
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
      {isWindowsElectron && (
        <div
          data-testid="windows-titlebar"
          data-tauri-drag-region
          className="gs-win-titlebar gs-chrome flex h-[var(--gs-win-caption-h,36px)] shrink-0 items-center justify-between gap-2 pl-3 pr-[var(--gs-win-caption-w,138px)] overflow-hidden"
        >
          <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 shrink-0">
            <span
              data-tauri-drag-region
              className="gs-brand-mark h-4 w-4 shrink-0"
              aria-hidden="true"
            >
              <StudioIcon name="brand-mark" size="md" weight="bold" />
            </span>
            <span
              data-tauri-drag-region
              className="text-[12.5px] font-semibold tracking-[-0.015em] whitespace-nowrap shrink-0 text-[var(--gs-text)]"
            >
              GameStudio
            </span>
          </div>
        </div>
      )}
      <div className="flex-1 min-h-0 w-full overflow-hidden flex flex-col lg:flex-row">
      {/* 左侧栏：按项目组织的可折叠导航树（总控对话 / 任务看板 / 项目知识库） */}
      <aside
        data-testid="desktop-sidebar"
        data-collapsed={leftSidebarCollapsed ? "true" : "false"}
        data-resizing={isLeftResizing ? "true" : "false"}
        aria-label="桌面端侧边栏"
        style={
          {
            "--gs-left-sidebar-w": `${effectiveLeftSidebarWidth}px`,
          } as CSSProperties
        }
        className={`gs-sidebar gs-chrome gs-desktop-sidebar relative lg:z-10 hidden lg:flex lg:shrink-0 lg:flex-col ${
          leftSidebarCollapsed
            ? "lg:w-0 overflow-hidden"
            : "lg:w-[var(--gs-left-sidebar-w)]"
        }`}
      >
        <div className="flex h-full w-full flex-col overflow-hidden">
          <div
            className="gs-desktop-sidebar-inner gs-sidebar-shell flex h-full w-[var(--gs-left-sidebar-w)] min-w-0 shrink-0 flex-col overflow-hidden"
            aria-hidden={leftSidebarCollapsed}
          >
        {!isWindowsElectron && (
        <div
          data-tauri-drag-region
          className={`flex shrink-0 items-center justify-between gap-2 min-w-0 overflow-hidden ${
            isMacDesktop ? "h-10 pl-[78px]" : "h-9 pl-3"
          } pr-2.5`}
        >
          <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 shrink-0">
            <span
              data-tauri-drag-region
              className="gs-brand-mark h-5 w-5 shrink-0"
              aria-hidden="true"
            >
              <StudioIcon name="brand-mark" size="lg" weight="bold" />
            </span>
            <span
              data-tauri-drag-region
              className="text-[13px] font-semibold tracking-[-0.02em] whitespace-nowrap shrink-0 text-[var(--gs-text)]"
            >
              GameStudio
            </span>
          </div>
        </div>
        )}

        <nav
          ref={sidebarNavScrollRef}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-2 pb-3 pt-2 space-y-3.5 text-[13px]"
        >
          {/* 全局通用区：跨项目共享的决策入口与通用能力库（独立于具体游戏项目） */}
          <div data-testid="sidebar-global-section" className="space-y-1">
            <div className="flex items-center justify-between px-2 pb-0.5">
              <span className="gs-section-label">工作室通用</span>
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                data-testid="nav-global-board"
                data-active={activeTab === "global_board" ? "true" : "false"}
                onClick={() => setActiveTab("global_board")}
                className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
              >
                <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                  <StudioIcon
                    name="layers"
                    size="md"
                    weight={activeTab === "global_board" ? "bold" : "regular"}
                    tone={activeTab === "global_board" ? "primary" : "muted"}
                  />
                  <span className="truncate">项目总览</span>
                </span>
                {globalActiveAndAttentionCount > 0 && (
                  <span className="text-[10.5px] gs-text-muted tabular-nums shrink-0">
                    {globalActiveAndAttentionCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="nav-global-chat"
                data-active={activeTab === "global_chat" ? "true" : "false"}
                onClick={() => setActiveTab("global_chat")}
                className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
              >
                <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                  <StudioIcon
                    name="sparkles"
                    size="md"
                    weight={activeTab === "global_chat" ? "bold" : "regular"}
                    tone={activeTab === "global_chat" ? "primary" : "muted"}
                  />
                  <span className="truncate">通用调度</span>
                </span>
                <StatusSignalIndicator
                  signal={globalChatSignal}
                  testId="sidebar-global-chat-signal"
                />
              </button>

              <button
                type="button"
                data-testid="nav-triage"
                data-active={activeTab === "triage" || activeTab === "inbox" ? "true" : "false"}
                onClick={() => setActiveTab("triage")}
                className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
              >
                <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                  <StudioIcon
                    name="zap"
                    size="md"
                    weight={activeTab === "triage" || activeTab === "inbox" ? "bold" : "regular"}
                    tone={
                      triageCount > 0
                        ? "warning"
                        : activeTab === "triage" || activeTab === "inbox"
                          ? "primary"
                          : "muted"
                    }
                  />
                  <span className="truncate">待我拍板</span>
                </span>
                {triageCount > 0 && (
                  <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[10px] font-semibold shrink-0">
                    {triageCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="nav-global-capabilities"
                data-active={activeTab === "capabilities" ? "true" : "false"}
                onClick={() => setActiveTab("capabilities")}
                className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
              >
                <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                  <StudioIcon
                    name="blocks"
                    size="md"
                    weight={activeTab === "capabilities" ? "bold" : "regular"}
                    tone={activeTab === "capabilities" ? "primary" : "muted"}
                  />
                  <span className="truncate">通用能力库</span>
                </span>
                {studioSkillsCount > 0 && (
                  <span className="text-[10.5px] gs-text-muted tabular-nums shrink-0">
                    {studioSkillsCount}
                  </span>
                )}
              </button>

              {orgFeatureFlags?.org_member_templates_v1 !== false && (
                <button
                  type="button"
                  data-testid="nav-global-member-templates"
                  data-active={activeTab === "member_templates" ? "true" : "false"}
                  onClick={() => setActiveTab("member_templates")}
                  className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] font-medium tracking-[-0.012em] transition"
                >
                  <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                    <StudioIcon
                      name="users"
                      size="md"
                      weight={activeTab === "member_templates" ? "bold" : "regular"}
                      tone={activeTab === "member_templates" ? "primary" : "muted"}
                    />
                    <span className="truncate">机器人模板</span>
                  </span>
                </button>
              )}

              <ToolPluginSidebarEntries
                studioPlugins={studioPlugins}
                activePluginDockId={activePluginDock?.pluginId ?? null}
                onTogglePluginDock={(pluginId) => togglePluginDock(pluginId)}
              />
            </div>
          </div>

          <div className="gs-sidebar-divider" aria-hidden="true" />

          {/* 我的项目：可折叠项目树（仅收纳项目级上下文与项目专属能力） */}
          <div data-testid="sidebar-projects-section" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1 px-2">
              <span className="gs-section-label">
                我的项目 ({projects.length})
              </span>
              {can("project_manage") && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    data-testid="sidebar-refresh-runtime-button"
                    title="刷新项目与运行时状态"
                    aria-label="刷新运行时"
                    disabled={refreshingRuntime}
                    onClick={() => void handleRefreshRuntime()}
                    className="gs-icon-btn gs-nav-item inline-flex h-6 w-6 items-center justify-center rounded-md gs-text-muted transition disabled:opacity-50"
                  >
                    <StudioIcon name="refresh" size="md" spin={refreshingRuntime} />
                  </button>
                  <button
                    type="button"
                    data-testid="sidebar-new-project-button"
                    title="新建或导入项目"
                    aria-label="新建项目"
                    onClick={() => openCreateProjectModal("idea")}
                    className="gs-icon-btn gs-nav-item inline-flex h-6 w-6 items-center justify-center rounded-md gs-text-muted transition"
                  >
                    <StudioIcon name="plus" size="md" />
                  </button>
                </div>
              )}
            </div>

            {proMode && (
              <button
                type="button"
                onClick={() => setSelectedProjectId("all")}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                  selectedProjectId === "all"
                    ? "gs-nav-item-active"
                    : "gs-nav-item"
                }`}
              >
                <span>全部项目视图</span>
                <span className="tabular-nums gs-text-muted">
                  {projects.length}
                </span>
              </button>
            )}

            {projects.length >= 6 && (
              <div className="px-1">
                <div className="gs-wiki-search-shell relative flex items-center rounded-lg px-2">
                  <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                  <input
                    type="text"
                    data-testid="sidebar-project-search"
                    value={projectSearchQuery}
                    onChange={(e) => setProjectSearchQuery(e.target.value)}
                    placeholder="筛选项目…"
                    className="w-full bg-transparent px-1.5 py-1 text-[11.5px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
                  />
                  {projectSearchQuery && (
                    <button
                      type="button"
                      aria-label="清空项目筛选"
                      onClick={() => setProjectSearchQuery("")}
                      className="gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      <StudioIcon name="close" size="xs" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1">
              {visibleSidebarProjects.map((p) => {
                const isCurrentProject = !inGlobalView && effectiveProjectId === p.id;
                const isExpanded =
                  expandedProjects[p.id] ?? isCurrentProject;
                const overview = overviewByProjectId.get(p.id);
                const isDuplicateName = duplicateProjectNames.has(
                  p.name.trim().toLowerCase(),
                );
                const disambigLabel = isDuplicateName
                  ? (() => {
                      const repoTail = overview?.repoPath
                        ? overview.repoPath.split(/[\\/]/).filter(Boolean).pop()
                        : null;
                      if (repoTail && repoTail.toLowerCase() !== p.name.trim().toLowerCase()) {
                        return repoTail;
                      }
                      if (p.slug.toLowerCase() !== p.name.trim().toLowerCase()) {
                        return p.slug;
                      }
                      return p.id.slice(0, 8);
                    })()
                  : null;
                const isPinned = pinnedProjectIds.includes(p.id);
                const projectDags = dagByProject[p.id]?.tasks ?? [];
                const activeCount =
                  (overview?.activeWorkersCount ?? 0) +
                  projectDags.filter(
                    (t) => t.status === "in_progress" || t.status === "queued",
                  ).length;
                const parentActive = proMode
                  ? selectedProjectId === p.id
                  : isCurrentProject && activeTab === "chat" && !isExpanded;

                const isChatActive =
                  activeTab === "chat" && isCurrentProject && projectViewMode === "chat";
                const isBoardActive =
                  activeTab === "chat" && isCurrentProject && projectViewMode === "board";
                const isReportsActive =
                  activeTab === "chat" && isCurrentProject && projectViewMode === "reports";
                const isKnowledgeActive =
                  activeTab === "chat" && isCurrentProject && projectViewMode === "knowledge";
                const isSkillsActive =
                  activeTab === "chat" && isCurrentProject && projectViewMode === "skills";
                const activePreviewProjectId =
                  rightDockOpen && activeRightDockTab?.kind === "game_preview"
                    ? ((activeRightDockTab.payload as { projectId?: string | null } | undefined)
                        ?.projectId ?? selectedProjectId)
                    : null;
                const isPreviewActive =
                  activePreviewProjectId === p.id ||
                  (activeTab === "chat" && isCurrentProject && projectViewMode === "preview");

                const isChatUnread = isProjectSubviewUnread(p.id, "chat");
                const isBoardUnread = isProjectSubviewUnread(p.id, "board");
                const isReportsUnread = isProjectSubviewUnread(p.id, "reports");
                const isKnowledgeUnread = isProjectSubviewUnread(p.id, "knowledge");
                const isSkillsUnread = isProjectSubviewUnread(p.id, "skills");
                const isPreviewUnread = isProjectSubviewUnread(p.id, "preview");

                const projectSignal = resolveProjectDispatchSignal({
                  threadStatus: overview?.status,
                  projectStatus: p.status,
                  pendingDecisionCount: overview?.pendingDecisionCount,
                  hasUnreadCompletion: isProjectOutcomeUnread?.(p.id) ?? false,
                });

                const openSubviewAndMarkSeen = (mode: ProjectViewMode) => {
                  markProjectSubviewSeen(p.id, mode);
                  openProjectView(p.id, mode);
                };

                return (
                  <div key={p.id} className="space-y-0.5">
                    <div
                      className={`group flex min-w-0 overflow-hidden items-center gap-1 rounded-lg px-1.5 py-1 text-[12.5px] transition ${
                        parentActive
                          ? "gs-nav-item-active"
                          : isCurrentProject && activeTab === "chat"
                            ? "font-semibold text-[var(--gs-text)] hover:bg-[var(--gs-accent-soft)]"
                            : "gs-nav-item"
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`sidebar-project-toggle-${p.slug}`}
                        aria-label={
                          isExpanded ? `折叠 ${p.name}` : `展开 ${p.name}`
                        }
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedProjects((prev) => ({
                            ...prev,
                            [p.id]: !(prev[p.id] ?? isCurrentProject),
                          }))
                        }
                        className="gs-icon-btn rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)] transition shrink-0"
                      >
                        <StudioIcon name="chevron-right" size="xs" className="gs-chevron" data-open={isExpanded ? "true" : "false"} />
                      </button>

                      <button
                        type="button"
                        data-testid={`sidebar-project-${p.slug}`}
                        title={p.name}
                        onClick={() => {
                          setExpandedProjects({ [p.id]: true });
                          markProjectOutcomeSeen?.(p.id);
                          if (proMode) {
                            setSelectedProjectId(p.id);
                            if (activeTab === "nodes" || activeTab === "users") {
                              setActiveTab("board");
                            }
                          } else if (activeTab === "chat" && projectViewMode !== "chat") {
                            openProjectView(p.id, projectViewMode);
                          } else {
                            openProjectChat(p.id);
                          }
                        }}
                        className="flex flex-1 min-w-0 overflow-hidden items-center justify-between gap-1.5 py-0.5 pr-1 text-left"
                      >
                        <span className="flex flex-1 items-center gap-2 min-w-0 overflow-hidden">
                          <span className="min-w-0 flex-1 flex flex-col overflow-hidden">
                            <span title={p.name} className="block truncate leading-tight">
                              {isPinned ? "★ " : ""}
                              {p.name}
                            </span>
                            {disambigLabel && (
                              <span
                                data-testid={`sidebar-project-disambig-${p.slug}`}
                                title={disambigLabel}
                                className="block truncate font-mono text-[9.5px] font-normal gs-text-muted leading-tight mt-0.5"
                              >
                                {disambigLabel}
                              </span>
                            )}
                          </span>
                        </span>

                        <span className="flex items-center gap-1.5 shrink-0 text-[10px] tabular-nums">
                          {activeCount > 0 && (
                            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                              {activeCount} 进行
                            </span>
                          )}
                          <StatusSignalIndicator
                            signal={projectSignal}
                            testId={`sidebar-project-signal-${p.slug}`}
                          />
                          {proMode && (
                            <span className="gs-badge gs-badge-neutral px-1 py-0 text-[10px]">
                              [P{p.priority}]
                            </span>
                          )}
                          {p.status === "paused" && (
                            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                              [暂停]
                            </span>
                          )}
                        </span>
                      </button>

                      {projects.length >= 6 && (
                        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`sidebar-project-pin-${p.slug}`}
                            title={isPinned ? "取消置顶" : "置顶项目"}
                            aria-label={isPinned ? `取消置顶 ${p.name}` : `置顶 ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePinProject(p.id);
                            }}
                            className="gs-icon-btn rounded p-0.5 text-[10px] gs-text-muted hover:text-[var(--gs-text)]"
                          >
                            <StudioIcon name="sparkles" size="xs" tone={isPinned ? "accent" : "muted"} />
                          </button>
                          {!isCurrentProject && (
                            <button
                              type="button"
                              data-testid={`sidebar-project-archive-${p.slug}`}
                              title="折叠归档此项目"
                              aria-label={`归档 ${p.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleArchiveProject(p.id);
                              }}
                              className="gs-icon-btn rounded p-0.5 text-[10px] gs-text-muted hover:text-[var(--gs-text)]"
                            >
                              <StudioIcon name="archive" size="xs" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div
                      className="gs-collapse"
                      data-open={isExpanded ? "true" : "false"}
                    >
                      <div className="gs-collapse-inner">
                        <div
                          data-testid={
                            isExpanded
                              ? `sidebar-project-tree-${p.slug}`
                              : undefined
                          }
                          aria-hidden={!isExpanded}
                          className="ml-3 border-l border-[var(--gs-hairline)] pl-2 py-0.5 space-y-0.5"
                        >
                          {/* 项目研发主链路 */}
                          <button
                            type="button"
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-chat"
                                  : `project-tree-${p.slug}-chat`
                                : undefined
                            }
                            data-active={isChatActive ? "true" : "false"}
                            data-unread={isChatUnread ? "true" : "false"}
                            onClick={() => openSubviewAndMarkSeen("chat")}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              {projectOrgSummaryByProject[p.id]?.director ? (
                                <MemberAvatar
                                  kind={projectOrgSummaryByProject[p.id]!.director!.kind}
                                  avatar={projectOrgSummaryByProject[p.id]!.director!.avatar}
                                  displayName={projectOrgSummaryByProject[p.id]!.director!.displayName}
                                  size="xs"
                                  className="!h-[18px] !w-[18px] shrink-0"
                                />
                              ) : (
                                <StudioIcon
                                  name="message"
                                  size="md"
                                  weight={isChatActive ? "bold" : "regular"}
                                  tone={isChatActive ? "primary" : "muted"}
                                />
                              )}
                              <span className="truncate">
                                {projectOrgSummaryByProject[p.id]?.director?.displayName || "总控对话"}
                              </span>
                            </span>
                            {isChatUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-chat"
                                    : `project-tree-${p.slug}-unread-chat`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </button>

                          <button
                            type="button"
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-board"
                                  : `project-tree-${p.slug}-board`
                                : undefined
                            }
                            data-active={isBoardActive ? "true" : "false"}
                            data-unread={isBoardUnread ? "true" : "false"}
                            onClick={() => openSubviewAndMarkSeen("board")}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <StudioIcon
                                name="kanban"
                                size="md"
                                weight={isBoardActive ? "bold" : "regular"}
                                tone={isBoardActive ? "primary" : "muted"}
                              />
                              <span className="truncate">任务看板</span>
                            </span>
                            {isBoardUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-board"
                                    : `project-tree-${p.slug}-unread-board`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </button>

                          <button
                            type="button"
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-reports"
                                  : `project-tree-${p.slug}-reports`
                                : undefined
                            }
                            data-active={isReportsActive ? "true" : "false"}
                            data-unread={isReportsUnread ? "true" : "false"}
                            onClick={() => openSubviewAndMarkSeen("reports")}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <StudioIcon
                                name="file-text"
                                size="md"
                                weight={isReportsActive ? "bold" : "regular"}
                                tone={isReportsActive ? "primary" : "muted"}
                              />
                              <span className="truncate">任务报告</span>
                            </span>
                            {isReportsUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-reports"
                                    : `project-tree-${p.slug}-unread-reports`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </button>

                          <button
                            type="button"
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-kb"
                                  : `project-tree-${p.slug}-kb`
                                : undefined
                            }
                            data-active={isKnowledgeActive ? "true" : "false"}
                            data-unread={isKnowledgeUnread ? "true" : "false"}
                            onClick={() => openSubviewAndMarkSeen("knowledge")}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <StudioIcon
                                name="book-open"
                                size="md"
                                weight={isKnowledgeActive ? "bold" : "regular"}
                                tone={isKnowledgeActive ? "primary" : "muted"}
                              />
                              <span className="truncate">Wiki</span>
                            </span>
                            {isKnowledgeUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-knowledge"
                                    : `project-tree-${p.slug}-unread-knowledge`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </button>

                          <button
                            type="button"
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-skills"
                                  : `project-tree-${p.slug}-skills`
                                : undefined
                            }
                            data-active={isSkillsActive ? "true" : "false"}
                            data-unread={isSkillsUnread ? "true" : "false"}
                            onClick={() => openSubviewAndMarkSeen("skills")}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <StudioIcon
                                name="sliders"
                                size="md"
                                weight={isSkillsActive ? "bold" : "regular"}
                                tone={isSkillsActive ? "primary" : "muted"}
                              />
                              <span className="truncate">项目能力</span>
                            </span>
                            {isSkillsUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-skills"
                                    : `project-tree-${p.slug}-unread-skills`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </button>

                          <a
                            href={buildGamePreviewHref(p.id)}
                            tabIndex={isExpanded ? 0 : -1}
                            data-testid={
                              isExpanded
                                ? isCurrentProject
                                  ? "project-view-tab-preview"
                                  : `project-tree-${p.slug}-preview`
                                : undefined
                            }
                            data-active={isPreviewActive ? "true" : "false"}
                            data-unread={isPreviewUnread ? "true" : "false"}
                            data-right-dock-preview-link="true"
                            title="在右侧栏打开游戏预览"
                            onClick={(e) => {
                              if (
                                e.metaKey ||
                                e.ctrlKey ||
                                e.shiftKey ||
                                e.altKey ||
                                e.button !== 0
                              ) {
                                return;
                              }
                              e.preventDefault();
                              markProjectSubviewSeen(p.id, "preview");
                              const href = buildGamePreviewHref(p.id);
                              if (!openExternalLink?.(href, "chat")) {
                                openRightDockPane?.({
                                  kind: "game_preview",
                                  singletonKey: `preview:${p.id}`,
                                  title: `预览 · ${p.name}`,
                                  payload: { projectId: p.id },
                                });
                              }
                              setMobileDrawerOpen(false);
                            }}
                            className="gs-sidebar-leaf flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <StudioIcon
                                name="gamepad"
                                size="md"
                                weight={isPreviewActive ? "bold" : "regular"}
                                tone={isPreviewActive ? "primary" : "muted"}
                              />
                              <span className="truncate">预览</span>
                            </span>
                            {isPreviewUnread && (
                              <span
                                data-testid={
                                  isCurrentProject
                                    ? "project-view-unread-preview"
                                    : `project-tree-${p.slug}-unread-preview`
                                }
                                aria-label="有新动态"
                                title="有新动态"
                                className="gs-sidebar-unread-dot shrink-0"
                              />
                            )}
                          </a>

                          {orgFeatureFlags?.org_member_templates_v1 !== false && (
                            <div className="group/teamrow flex items-center gap-0.5">
                              <button
                                type="button"
                                tabIndex={isExpanded ? 0 : -1}
                                data-testid={
                                  isExpanded
                                    ? isCurrentProject
                                      ? "project-view-tab-team"
                                      : `project-tree-${p.slug}-team`
                                    : undefined
                                }
                                data-active={
                                  activeTab === "chat" &&
                                  isCurrentProject &&
                                  projectViewMode === "team"
                                    ? "true"
                                    : "false"
                                }
                                onClick={() => openSubviewAndMarkSeen("team")}
                                className="gs-sidebar-leaf flex min-w-0 flex-1 items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition"
                              >
                                <span className="inline-flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                                  <StudioIcon
                                    name="users"
                                    size="md"
                                    weight={
                                      activeTab === "chat" &&
                                      isCurrentProject &&
                                      projectViewMode === "team"
                                        ? "bold"
                                        : "regular"
                                    }
                                    tone={
                                      activeTab === "chat" &&
                                      isCurrentProject &&
                                      projectViewMode === "team"
                                        ? "primary"
                                        : "muted"
                                    }
                                  />
                                  <span className="truncate">团队与机器人</span>
                                </span>
                                {(projectOrgSummaryByProject[p.id]?.count ?? 0) > 0 && (
                                  <span className="shrink-0 text-[10.5px] gs-text-muted tabular-nums">
                                    {projectOrgSummaryByProject[p.id]!.count}
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                tabIndex={isExpanded ? 0 : -1}
                                data-testid={
                                  isExpanded && isCurrentProject
                                    ? "sidebar-quick-add-bot"
                                    : undefined
                                }
                                aria-label={`为 ${p.name} 添加机器人或成员`}
                                title="添加机器人 / 成员"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAddMemberModalProjectId(p.id);
                                }}
                                className="gs-icon-btn inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--gs-text-muted)] opacity-70 hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] hover:opacity-100 transition"
                              >
                                <StudioIcon name="plus" size="xs" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {archivedSidebarProjects.length > 0 && (
                <div className="pt-1.5">
                  <button
                    type="button"
                    data-testid="sidebar-archived-projects-toggle"
                    onClick={() => setShowArchivedProjects((v) => !v)}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)] transition"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <StudioIcon name="archive" size="xs" />
                      <span>已折叠归档 ({archivedSidebarProjects.length})</span>
                    </span>
                    <StudioIcon
                      name="chevron-right"
                      size="xs"
                      className="gs-chevron"
                      data-open={showArchivedProjects ? "true" : "false"}
                    />
                  </button>
                  {showArchivedProjects && (
                    <div className="mt-1 space-y-0.5 pl-2">
                      {archivedSidebarProjects.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-1 rounded-md px-2 py-1 text-[11.5px] gs-text-muted hover:bg-[var(--gs-surface-hover)]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              toggleArchiveProject(p.id);
                              openProjectChat(p.id);
                            }}
                            className="truncate text-left flex-1 hover:text-[var(--gs-text)]"
                          >
                            {p.name}
                          </button>
                          <button
                            type="button"
                            title="恢复到列表"
                            onClick={() => toggleArchiveProject(p.id)}
                            className="shrink-0 text-[10px] hover:text-[var(--gs-text)]"
                          >
                            恢复
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 专业模式工程视图 */}
          {(proMode || workshopOpen) && (
            <div className="space-y-1 pt-2 mt-2">
              <button
                type="button"
                aria-expanded={showAdvancedMenu}
                onClick={() => setWorkshopOpen((v) => !v)}
                className="flex w-full items-center justify-between px-2 py-1.5 text-[11px] font-medium tracking-wider gs-text-muted hover:text-[var(--gs-text)] transition"
              >
                <span className="inline-flex items-center gap-1.5">
                  <StudioIcon name="wrench" size="xs" />
                  <span>专业工程视图</span>
                </span>
                <StudioIcon name="chevron-right" size="sm" className="gs-chevron" data-open={showAdvancedMenu ? "true" : "false"} />
              </button>

              <div
                className="gs-collapse"
                data-open={showAdvancedMenu ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  <div className="space-y-0.5 pt-1 text-xs">
                  <button
                    type="button"
                    data-testid="nav-dashboard"
                    onClick={() => setActiveTab("dashboard")}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "dashboard"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="home" size="md" className="shrink-0" />
                    <span className="truncate">游戏大厅</span>
                  </button>
                  <button
                    type="button"
                    data-testid="nav-studio"
                    onClick={() => {
                      if (selectedProjectId === "all" && projects[0]) {
                        openGameStudio(projects[0].id);
                      } else {
                        setActiveTab("studio");
                      }
                    }}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "studio"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="sparkles" size="md" className="shrink-0" />
                    <span className="truncate">创作工作台</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("capabilities")}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "capabilities"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="blocks" size="md" className="shrink-0" />
                    <span className="truncate">能力包工坊</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("workflows")}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "workflows"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="layers" size="md" className="shrink-0" />
                    <span className="truncate">工作流编排</span>
                  </button>
                  <button
                    type="button"
                    data-testid="nav-discussions"
                    onClick={() => setActiveTab("discussions")}
                    className={`flex w-full min-w-0 overflow-hidden items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "discussions"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-2">
                      <StudioIcon name="lightbulb" size="md" className="shrink-0" />
                      <span className="truncate">方案讨论室</span>
                    </span>
                    {openDiscCount > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--gs-surface-subtle)] gs-text-muted px-1.5 py-0 text-[10px] tabular-nums">
                        {openDiscCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="nav-board"
                    onClick={() => setActiveTab("board")}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "board"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="folder-kanban" size="md" className="shrink-0" />
                    <span className="truncate">研发看板 & DAG</span>
                  </button>
                  <button
                    type="button"
                    data-testid="nav-chats"
                    onClick={() => setActiveTab("chats")}
                    className={`flex w-full min-w-0 overflow-hidden items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "chats"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-2">
                      <StudioIcon name="message" size="md" className="shrink-0" />
                      <span className="truncate">AI 执行会话</span>
                    </span>
                    {chatBadgeCount > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--gs-surface-subtle)] gs-text-muted px-1.5 py-0 text-[10px] tabular-nums">
                        {chatBadgeCount}
                      </span>
                    )}
                  </button>
                  {can("user_manage") && (
                    <button
                      type="button"
                      data-testid="sidebar-users-rbac"
                      onClick={() => setActiveTab("users")}
                      className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                        activeTab === "users"
                          ? "gs-nav-item-active"
                          : "gs-nav-item"
                      }`}
                    >
                      <StudioIcon name="users" size="md" className="shrink-0" />
                      <span className="truncate">账号与权限管理</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="nav-nodes"
                    onClick={() => navigateGovernance("runners")}
                    className={`flex w-full min-w-0 overflow-hidden items-center gap-2 rounded-lg px-2.5 py-1.5 transition ${
                      activeTab === "nodes" && governanceSection === "runners"
                        ? "gs-nav-item-active"
                        : "gs-nav-item"
                    }`}
                  >
                    <StudioIcon name="cpu" size="md" className="shrink-0" />
                    <span className="truncate">Runner 与锁监控</span>
                  </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </nav>

        {/* 侧栏左下角：Codex 风格极简头像行与同排安静订阅额度 CD 圆盘图标 */}
        <div
          ref={accountMenuRef}
          className="relative p-2 text-xs"
        >
          {accountMenuPresence.mounted && (
            <div
              data-testid="account-menu-popover"
              data-motion-state={accountMenuPresence.phase}
              role="menu"
              aria-label="账户与设置菜单"
              className="gs-surface-elevated gs-popover absolute bottom-14 left-2 right-2 z-50 rounded-[12px] border p-1.5 text-xs space-y-0.5"
            >
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-[var(--gs-border)] mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar user={user} size="md" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--gs-text)]">
                      {user?.displayName ?? "创作者"}
                    </div>
                    <div className="truncate text-[11px] gs-text-muted font-mono">
                      @{user?.username ?? "admin"}
                    </div>
                  </div>
                </div>
                <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] gs-text-muted shrink-0">
                  {roleLabel}
                </span>
              </div>

              {user?.mustChangePassword && !dismissedDefaultPwdNotice && (
                <div
                  data-testid="default-password-banner"
                  className="gs-callout gs-callout-warning mx-0.5 mb-1 rounded-lg px-2 py-1.5 flex items-center justify-between gap-1.5 text-[11px]"
                >
                  <button
                    type="button"
                    data-testid="banner-change-password-button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setAccountModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 min-w-0 text-left text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                  >
                    <StudioIcon name="key" size="xs" tone="warning" className="shrink-0" />
                    <span className="truncate font-medium">修改默认管理员密码</span>
                  </button>
                  <button
                    type="button"
                    aria-label="暂不提醒修改默认密码"
                    onClick={() => setDismissedDefaultPwdNotice(true)}
                    className="gs-icon-btn shrink-0 rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
              )}

              {hasRuntimeDrift && (
                <div
                  data-testid="server-stale-warning"
                  className="gs-callout gs-callout-warning mx-0.5 mb-1 rounded-lg p-2 space-y-1.5"
                >
                  <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--gs-text-secondary)]">
                    <StudioIcon name="shield-alert" size="sm" tone="warning" className="mt-0.5" />
                    <span>
                      {needsRepoRebuild
                        ? `检测到源码存在未构建改动，需先构建再重启服务端生效${
                            healthz?.pendingMigrationsCount
                              ? `（含待执行迁移 ${healthz.pendingMigrationsCount} 项）`
                              : ""
                          }`
                        : needsServerRestart
                          ? `服务版本与前端/迁移存在滞后，建议重启服务端使新版本生效${
                              healthz?.pendingMigrationsCount
                                ? `（待执行迁移 ${healthz.pendingMigrationsCount} 项）`
                                : ""
                            }`
                          : "检测到网页端已有新版本构建，刷新页面即可加载最新界面与图标"}
                    </span>
                  </div>
                  {canSelfRebuild && (
                    <button
                      type="button"
                      data-testid="menu-self-rebuild-restart-button"
                      disabled={rebuildingBackendServer}
                      onClick={() => {
                        void handleSelfRebuildFromMenu();
                      }}
                      className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
                    >
                      <StudioIcon name="refresh" size="xs" spin={rebuildingBackendServer} />
                      <span>
                        {rebuildingBackendServer ? "正在构建并重启..." : "一键构建并重启"}
                      </span>
                    </button>
                  )}
                  {needsServerRestart && !canSelfRebuild && (isLocalDesktopServer || can("governance_manage")) && (
                    <button
                      type="button"
                      data-testid="restart-server-from-menu-button"
                      disabled={restartingBackendServer}
                      onClick={() => {
                        void handleRestartServerFromMenu();
                      }}
                      className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
                    >
                      <StudioIcon name="refresh" size="xs" spin={restartingBackendServer} />
                      <span>
                        {restartingBackendServer
                          ? "正在重启服务端..."
                          : isLocalDesktopServer
                            ? "立即重启本地服务端"
                            : "立即重启服务端"}
                      </span>
                    </button>
                  )}
                  {!isNativeApp &&
                    (frontendFreshness.clientBundleStale ||
                      frontendFreshness.serverWebBuildMismatch) && (
                      <button
                        type="button"
                        data-testid="reload-latest-web-button"
                        disabled={reloadingLatestWeb}
                        onClick={() => {
                          setAccountMenuOpen(false);
                          handleReloadLatestWeb();
                        }}
                        className="gs-btn-ghost inline-flex w-full items-center justify-center gap-1 rounded-md border border-[var(--gs-border-strong)] px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
                      >
                        <StudioIcon name="refresh" size="xs" spin={reloadingLatestWeb} />
                        <span>{reloadingLatestWeb ? "正在清理缓存并刷新..." : "立即刷新加载新版页面"}</span>
                      </button>
                    )}
                </div>
              )}

              <button
                type="button"
                role="menuitem"
                data-testid="nav-settings"
                onClick={() => {
                  setAccountMenuOpen(false);
                  openSettings("general");
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                  activeTab === "settings" ? "gs-nav-item-active" : "gs-nav-item"
                }`}
              >
                <StudioIcon name="settings" size="md" tone="muted" />
                <span>设置</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="open-account-modal-button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setAccountModalOpen(true);
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
              >
                <StudioIcon name="user-cog" size="md" tone="muted" />
                <span>账户与安全</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-refresh-all-button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  void refreshAll();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
              >
                <StudioIcon name="refresh" size="md" tone="muted" spin={loadingData} />
                <span>刷新全部数据</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-reload-client-ui-button"
                disabled={reloadingLatestWeb}
                onClick={() => {
                  setAccountMenuOpen(false);
                  handleReloadLatestWeb();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
              >
                <StudioIcon name="refresh" size="md" tone="muted" spin={reloadingLatestWeb} />
                <span>{reloadingLatestWeb ? "正在刷新界面..." : "刷新客户端界面"}</span>
              </button>

              {(isLocalDesktopServer || can("governance_manage")) && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-restart-server-button"
                  disabled={restartingBackendServer || serverRestartState.phase === "restarting"}
                  onClick={() => {
                    void handleRestartServerFromMenu();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
                >
                  <StudioIcon
                    name="refresh"
                    size="md"
                    tone="muted"
                    spin={restartingBackendServer || serverRestartState.phase === "restarting"}
                  />
                  <span>
                    {restartingBackendServer || serverRestartState.phase === "restarting"
                      ? "正在重启服务端..."
                      : isLocalDesktopServer
                        ? "重启本地服务端"
                        : "重启服务端"}
                  </span>
                </button>
              )}

              <div className="my-1 border-t border-[var(--gs-border-subtle)]" />

              <button
                type="button"
                role="menuitem"
                data-testid="menu-logout-button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  void logout();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:text-[var(--gs-danger)] transition"
              >
                <StudioIcon name="logout" size="md" />
                <span>退出登录</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              data-testid="account-menu-trigger"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              onClick={() => {
                setQuotaPopoverOpen(false);
                setAccountMenuOpen((v) => !v);
              }}
              className={`flex flex-1 min-w-0 overflow-hidden items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                accountMenuOpen ? "gs-nav-item-active" : "gs-nav-item"
              }`}
            >
              <span className="flex flex-1 items-center gap-2.5 min-w-0 overflow-hidden">
                <span className="relative inline-flex shrink-0">
                  <UserAvatar
                    user={user}
                    size="md"
                    testId="sidebar-user-avatar"
                  />
                  {(user?.mustChangePassword || hasRuntimeDrift) && (
                    <span
                      data-testid="avatar-security-dot"
                      title={
                        user?.mustChangePassword
                          ? "建议修改默认密码"
                          : "服务端需要重启以同步最新构建或迁移"
                      }
                      className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full gs-dot-warning ring-2 ring-[var(--gs-sidebar)]"
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1 overflow-hidden">
                  <span
                    title={user?.displayName ?? "创作者"}
                    className="block truncate text-xs font-medium leading-tight"
                  >
                    {user?.displayName ?? "创作者"}
                  </span>
                  <span
                    title={`@${user?.username ?? "admin"}`}
                    className="block truncate text-[10px] gs-text-muted font-mono leading-tight mt-0.5"
                  >
                    @{user?.username ?? "admin"}
                  </span>
                </span>
              </span>
            </button>
          </div>
        </div>
        </div>
        </div>
        {!leftSidebarCollapsed && (
          <PanelResizeHandle
            side="left"
            testId="left-sidebar-resize-handle"
            ariaLabel="调整左侧栏宽度"
            width={effectiveLeftSidebarWidth}
            minWidth={MIN_LEFT_SIDEBAR_WIDTH}
            maxWidth={leftSidebarMaxAllowed}
            defaultWidth={DEFAULT_LEFT_SIDEBAR_WIDTH}
            onWidthChange={setLeftSidebarWidth}
            onReset={resetLeftSidebarWidth}
            onResizeStart={() => {
              setAccountMenuOpen(false);
              setQuotaPopoverOpen(false);
              setIsLeftResizing(true);
            }}
            onResizeEnd={() => setIsLeftResizing(false)}
          />
        )}
      </aside>

      {/* 中间主体区：Orca 风格圆角 Shell Card + 36px 极简顶栏 + 纯净画布 */}
      <div
        data-shell-card-wrapper="true"
        className={`flex-1 min-w-0 min-h-0 flex flex-col ${
          isWindowsElectron
            ? "lg:pt-0 lg:pb-[var(--gs-shell-inset)]"
            : "lg:py-[var(--gs-shell-inset)]"
        } lg:pr-[var(--gs-shell-inset)] ${
          leftSidebarCollapsed ? "lg:pl-[var(--gs-shell-inset)]" : "lg:pl-0"
        }`}
      >
        <div
          data-shell-card="true"
          className="gs-shell-card flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden lg:rounded-[var(--gs-shell-radius)]"
        >
        <header
          data-tauri-drag-region
          className={`gs-topbar gs-chrome hidden lg:flex shrink-0 items-center justify-between gap-3 overflow-hidden ${
            isMacDesktop ? "h-10" : "h-9"
          } ${
            isMacDesktop && leftSidebarCollapsed ? "pl-[78px]" : "pl-2.5"
          } pr-3.5 text-xs transition-[padding-left] duration-[var(--gs-dur-panel)]`}
        >
          <div data-tauri-drag-region className="flex flex-1 items-center gap-2 min-w-0 overflow-hidden">
            <button
              type="button"
              data-tauri-drag-region="false"
              data-testid="toggle-left-sidebar-button"
              aria-label={
                leftSidebarCollapsed ? "展开左侧栏" : "收起左侧栏"
              }
              aria-expanded={!leftSidebarCollapsed}
              title={
                leftSidebarCollapsed
                  ? "展开左侧项目导航 (⌘B)"
                  : "收起左侧项目导航 (⌘B)"
              }
              onClick={() => {
                setLeftSidebarCollapsed((prev) => {
                  const next = !prev;
                  if (next) {
                    setAccountMenuOpen(false);
                    setQuotaPopoverOpen(false);
                  }
                  return next;
                });
              }}
              className="gs-icon-btn inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-accent-soft)] hover:text-[var(--gs-text)] transition"
            >
              {leftSidebarCollapsed ? (
                <StudioIcon name="panel-left-open" size="md" weight="regular" />
              ) : (
                <StudioIcon name="panel-left-close" size="md" weight="regular" />
              )}
            </button>
            {navigationBackTarget && (
              <>
                <button
                  type="button"
                  data-tauri-drag-region="false"
                  data-testid="topbar-back-button"
                  aria-label={`返回 ${navigationBackTarget.label}`}
                  title={`返回 ${navigationBackTarget.label} (${isMacDesktop ? "⌘[" : "Alt+←"})`}
                  onClick={() => goBackNavigation()}
                  className="gs-icon-btn inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-accent-soft)] hover:text-[var(--gs-text)] transition"
                >
                  <StudioIcon name="arrow-left" size="sm" />
                </button>
                <span
                  aria-hidden="true"
                  className="h-3.5 w-px shrink-0 bg-[var(--gs-hairline)]"
                />
              </>
            )}
            {inWorkerLiveSession && effectiveProject && focusedWorkerSessionJobId ? (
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
            ) : activeTab === "chat" && effectiveProject ? (
              <>
                {projectViewMode !== "chat" ? (
                  <button
                    type="button"
                    data-tauri-drag-region="false"
                    data-testid="topbar-breadcrumb-project"
                    title={`前往 ${effectiveProject.name} 总控对话`}
                    onClick={() =>
                      openProjectView(effectiveProject.id, "chat", {
                        navigationMode: "peer",
                      })
                    }
                    className="rounded-md px-1.5 py-0.5 text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] transition min-w-0 truncate max-w-[220px]"
                  >
                    {effectiveProject.name}
                  </button>
                ) : (
                  <span
                    data-tauri-drag-region
                    title={effectiveProject.name}
                    className="text-[13px] font-semibold tracking-[-0.015em] min-w-0 truncate max-w-[220px]"
                  >
                    {effectiveProject.name}
                  </span>
                )}
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  tone="muted"
                  className="opacity-55 shrink-0"
                />
                <span data-tauri-drag-region className="gs-text-muted font-medium shrink-0 whitespace-nowrap">
                  {focusedWorkerSessionJobId
                    ? "Worker 实时会话"
                    : PROJECT_SUBVIEW_LABELS[projectViewMode]}
                </span>
                {showTopbarActiveStatus && topbarActiveSignal && (
                  <span
                    data-tauri-drag-region
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium gs-text-secondary"
                  >
                    <StatusSignalIndicator signal={topbarActiveSignal} />
                    <span>{topbarActiveSignal.label}</span>
                  </span>
                )}
              </>
            ) : activeTab === "settings" ? (
              <>
                <span
                  data-tauri-drag-region
                  className="text-[13px] font-semibold tracking-[-0.015em]"
                >
                  设置中心
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  tone="muted"
                  className="opacity-55 shrink-0"
                />
                <span data-tauri-drag-region className="gs-text-muted font-medium">
                  {SETTINGS_SECTION_LABELS[settingsSection] ?? "常规"}
                </span>
              </>
            ) : inGlobalView ||
              activeTab === "triage" ||
              activeTab === "inbox" ||
              activeTab === "capabilities" ||
              activeTab === "member_templates" ? (
              <>
                <span
                  data-tauri-drag-region
                  className="text-[13px] font-semibold tracking-[-0.015em]"
                >
                  工作室通用
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  tone="muted"
                  className="opacity-55 shrink-0"
                />
                <span data-tauri-drag-region className="gs-text-muted font-medium">
                  {TAB_TITLES[activeTab]}
                </span>
                {activeTab === "global_chat" && globalThreadBusy && (
                  <span
                    data-tauri-drag-region
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium gs-text-secondary"
                  >
                    <StatusSignalIndicator signal={globalChatSignal} />
                    <span>
                      {globalChatSignal.kind === "attention"
                        ? "待确认"
                        : globalChatSignal.kind === "blocked_error"
                          ? "需留意"
                          : "调度推进中"}
                    </span>
                  </span>
                )}
              </>
            ) : (
              <>
                <span
                  data-tauri-drag-region
                  className="text-[13px] font-semibold tracking-[-0.015em]"
                >
                  {TAB_TITLES[activeTab]}
                </span>
                {activeTab !== "dashboard" &&
                  effectiveProject && (
                    <>
                      <StudioIcon
                        name="chevron-right"
                        size="xs"
                        tone="muted"
                        className="opacity-55 shrink-0"
                      />
                      <span
                        data-tauri-drag-region
                        className="gs-text-muted truncate max-w-[220px]"
                      >
                        {selectedProjectId === "all"
                          ? "全部游戏项目"
                          : effectiveProject.name}
                      </span>
                    </>
                  )}
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {inWorkerLiveSession && effectiveProject ? (
              <>
                {activeWorkerSessionHeader?.canStop && (
                  <button
                    type="button"
                    data-tauri-drag-region="false"
                    data-testid="worker-topbar-stop"
                    disabled={activeWorkerSessionHeader.busyAction}
                    onClick={() =>
                      void activeWorkerSessionHeader.actionsRef.current.onStop?.()
                    }
                    className="gs-btn-danger inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium disabled:opacity-50"
                  >
                    <StudioIcon name="stop" size="xs" />
                    <span>停止</span>
                  </button>
                )}

                {!activeWorkerSessionHeader?.canStop &&
                  activeWorkerSessionHeader?.canRetry && (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="worker-topbar-retry"
                      disabled={activeWorkerSessionHeader.busyAction}
                      onClick={() =>
                        void activeWorkerSessionHeader.actionsRef.current.onRetry?.()
                      }
                      className="gs-btn-primary inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="retry" size="xs" />
                      <span>增量续跑</span>
                    </button>
                  )}

                <button
                  type="button"
                  data-tauri-drag-region="false"
                  data-testid="worker-canvas-dock-right"
                  aria-label="停靠右侧栏"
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
                  title="将实时会话停靠至右侧栏，与总控对话或看板并排对照"
                  className={`gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border text-[11px] font-medium ${
                    executionDrawerOpen
                      ? "w-7 justify-center px-0"
                      : "px-2"
                  }`}
                >
                  <StudioIcon name="panel-right-open" size="xs" />
                  {!executionDrawerOpen && <span>停靠右侧栏</span>}
                </button>
              </>
            ) : (
              activeTab === "chat" &&
              effectiveProject && (
                <>
                  {orgFeatureFlags?.org_member_templates_v1 !== false && (() => {
                    const summary = projectOrgSummaryByProject[effectiveProject.id];
                    const director = summary?.director ?? null;
                    const stackMembers = (summary?.members ?? []).slice(0, 3);
                    return (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {director && (
                          <button
                            type="button"
                            data-tauri-drag-region="false"
                            data-testid="topbar-director-persona-btn"
                            title={`查看并设置 ${director.displayName}`}
                            onClick={() =>
                              openRightDockPane?.({
                                kind: "member_profile",
                                payload: {
                                  projectId: effectiveProject.id,
                                  memberId: director.memberId,
                                  initialTab: "profile",
                                },
                              })
                            }
                            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] pl-1 pr-2 text-[11px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] transition"
                          >
                            <MemberAvatar
                              kind={director.kind}
                              avatar={director.avatar}
                              displayName={director.displayName}
                              size="xs"
                              className="!h-5 !w-5"
                            />
                            <span className="max-w-[84px] truncate">{director.displayName}</span>
                          </button>
                        )}
                        {stackMembers.length > 0 && (
                          <button
                            type="button"
                            data-tauri-drag-region="false"
                            data-testid="topbar-team-avatars"
                            title={`查看团队与机器人（${summary?.count ?? stackMembers.length}）`}
                            onClick={() =>
                              openProjectView(effectiveProject.id, "team", {
                                navigationMode: "peer",
                              })
                            }
                            className="hidden xl:inline-flex h-7 items-center -space-x-1.5 rounded-full px-1 hover:bg-[var(--gs-surface-hover)] transition"
                          >
                            {stackMembers.map((m) => (
                              <MemberAvatar
                                key={m.memberId}
                                kind={m.kind}
                                avatar={m.avatar}
                                displayName={m.displayName}
                                size="xs"
                                className="!h-5 !w-5 ring-2 ring-[var(--gs-surface)]"
                              />
                            ))}
                            {(summary?.count ?? 0) > 3 && (
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--gs-surface-subtle)] text-[9px] font-medium text-[var(--gs-text-muted)] ring-2 ring-[var(--gs-surface)] tabular-nums">
                                +{(summary?.count ?? 0) - 3}
                              </span>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          data-tauri-drag-region="false"
                          data-testid="topbar-add-bot-btn"
                          title="添加机器人或成员到当前项目"
                          onClick={() => setAddMemberModalProjectId(effectiveProject.id)}
                          className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-full border border-[var(--gs-border)] px-2 text-[11px] font-medium transition"
                        >
                          <StudioIcon name="plus" size="xs" />
                          <span>添加</span>
                        </button>
                      </div>
                    );
                  })()}
                  {(topbarActiveCount > 0 ||
                    ((projectViewMode === "chat" || projectViewMode === "board") &&
                      topbarTotalTasks > 0)) && (
                    <button
                      type="button"
                      data-tauri-drag-region="false"
                      data-testid="topbar-progress-pill"
                      onClick={() => openExecutionDrawer("workers", null, null)}
                      title="打开右侧栏查看进度与后台 Worker"
                      className="gs-btn-ghost inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium tabular-nums transition"
                    >
                      {topbarRunningCount > 0 ? (
                        <span className="h-1.5 w-1.5 rounded-full shrink-0 gs-dot gs-dot-success gs-dot-breathe" />
                      ) : topbarActiveCount > 0 ? (
                        <StudioIcon name="clock" size="xs" tone="muted" />
                      ) : (
                        <StudioIcon name="check-circle" size="xs" tone="muted" />
                      )}
                      <span>
                        {topbarRunningCount > 0
                          ? `${topbarRunningCount} 进行中`
                          : topbarActiveCount > 0
                            ? `${topbarActiveCount} 待推进`
                            : `${topbarDoneTasks}/${topbarTotalTasks}`}
                      </span>
                    </button>
                  )}
                </>
              )
            )}

            {(inGlobalView ||
              executionDrawerOpen ||
              (rightDockTabs?.length ?? 0) > 0 ||
              (effectiveProject && activeTab === "chat")) && (
              <button
                type="button"
                data-tauri-drag-region="false"
                data-testid="open-execution-drawer-button"
                aria-label={
                  executionDrawerOpen ? "收起右侧详情栏" : "展开右侧详情栏"
                }
                aria-expanded={executionDrawerOpen}
                aria-controls="execution-inspector-drawer"
                title={
                  executionDrawerOpen
                    ? "收起右侧详情栏 (⌘. / Esc)"
                    : inGlobalView
                      ? "展开全工作室执行队列 (⌘.)"
                      : "展开右侧详情栏 (⌘.)"
                }
                onClick={() =>
                  toggleExecutionDrawer(
                    undefined,
                    inGlobalView ? "global_queue" : "project",
                  )
                }
                  className={`gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent transition ${
                    executionDrawerOpen
                      ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                      : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-accent-soft)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  {executionDrawerOpen ? (
                    <StudioIcon name="panel-right-close" size="md" weight="regular" />
                  ) : (
                    <StudioIcon name="panel-right-open" size="md" weight="regular" />
                  )}
              </button>
            )}
          </div>
        </header>

        {/* 移动端原生 App 单行顶部栏（左上抽屉触发 + 纯文本路径 + 紧凑额度/详情或头像） */}
        <MobileAppHeader
          activeTab={activeTab}
          projectViewMode={projectViewMode}
          settingsSection={settingsSection}
          projectName={effectiveProject?.name ?? null}
          connectionChannel={connectionChannel}
          wsStatus={wsStatus}
          triageCount={triageCount}
          activeWorkersCount={
            inStudioGlobalScope ? mobileGlobalRunningCount : topbarRunningCount
          }
          mobileDrawerOpen={mobileDrawerOpen}
          onOpenDrawer={() => {
            if (executionDrawerOpen) {
              closeExecutionDrawer();
            }
            setMobileDrawerOpen(true);
          }}
          executionDrawerOpen={executionDrawerOpen}
          onToggleExecutionDrawer={() =>
            toggleExecutionDrawer(
              undefined,
              inStudioGlobalScope ? "global_queue" : "project",
            )
          }
          subscriptionUsage={subscriptionUsage}
          subscriptionUsageLoading={subscriptionUsageLoading}
          subscriptionUsageError={subscriptionUsageError}
          mobileQuotaPopoverOpen={mobileQuotaPopoverOpen}
          onMobileQuotaOpenChange={(nextOpen) => {
            if (nextOpen && !subscriptionUsage && !subscriptionUsageLoading) {
              void refreshSubscriptionUsage(false);
            }
            setMobileQuotaPopoverOpen(nextOpen);
          }}
          onRefreshSubscriptionUsage={refreshSubscriptionUsage}
          onClearQuotaCooldown={async (poolKey) => {
            await api.clearQuotaCooldown(poolKey);
            await refreshSubscriptionUsage(true);
          }}
          onOpenSettings={openSettings}
          displayName={user?.displayName || user?.username || "制作人"}
          displayInitial={displayInitial}
          avatarId={user?.avatarId}
          avatarUrl={user?.avatarUrl}
          username={user?.username || "producer"}
          roleLabel={roleLabel}
          mustChangePassword={Boolean(user?.mustChangePassword)}
          loadingData={loadingData}
          topAccountMenuOpen={mobileTopAccountMenuOpen}
          onTopAccountMenuOpenChange={setMobileTopAccountMenuOpen}
          onOpenAccountModal={() => setAccountModalOpen(true)}
          onRefreshAll={() => void refreshAll()}
          onLogout={() => void logout()}
          canGoBack={Boolean(
            (activeTab !== "global_home" ||
              inWorkerLiveSession ||
              activeMobileSubPane === "reader") &&
              (canGoBackNavigation ||
                inWorkerLiveSession ||
                activeMobileSubPane === "reader" ||
                activeTab !== "global_home"),
          )}
          backLabel={anyNavigationBackTarget?.label ?? null}
          onNavigateBack={handleUnifiedMobileBack}
          onReturnGlobalHome={() => {
            setActiveTab("global_home", { navigationMode: "peer" });
            clearNavigationBackTarget();
          }}
          inWorkerLiveSession={inWorkerLiveSession}
          workerRoleLabel={activeWorkerSessionHeader?.roleLabel ?? null}
          workerTaskTitle={activeWorkerSessionHeader?.taskTitle ?? null}
          mobileSubPane={activeMobileSubPane}
          directorMember={
            effectiveProject
              ? projectOrgSummaryByProject[effectiveProject.id]?.director ?? null
              : null
          }
          onOpenDirectorProfile={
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
              : undefined
          }
          onOpenAddMember={
            effectiveProject && orgFeatureFlags?.org_member_templates_v1 !== false
              ? () => setAddMemberModalProjectId(effectiveProject.id)
              : undefined
          }
        />

        {/* 断线重连 / 服务端热重启轻提示条（正常在线时零渲染，不增加顶栏负担） */}
        {showConnectionSyncBanner && (
          <div
            data-testid="connection-sync-banner"
            role="status"
            aria-live="polite"
            className={`shrink-0 border-b px-3.5 py-1.5 text-[11.5px] text-[var(--gs-text)] flex items-center justify-between gap-2 ${
              serverRestartState.phase === "reconnected"
                ? "border-[var(--gs-success-border)] bg-[var(--gs-success-soft)]"
                : "border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)]"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {serverRestartState.phase === "reconnected" ? (
                <StudioIcon name="check-circle" size="xs" tone="success" />
              ) : serverRestartState.phase === "restarting" ||
                wsStatus === "connecting" ||
                syncStatus === "syncing" ? (
                <StudioIcon name="loader" size="xs" tone="warning" spin />
              ) : (
                <StudioIcon name="alert-triangle" size="xs" tone="warning" />
              )}
              <span className="truncate">
                {serverRestartState.phase !== "idle" && serverRestartState.message
                  ? serverRestartState.message
                  : syncError
                    ? syncError
                    : wsStatus === "connecting"
                      ? "连接恢复中，正在重新同步工作台数据…"
                      : "与控制面连接已断开，已保留当前内容，等待自动重连…"}
              </span>
            </div>
            {serverRestartState.phase !== "reconnected" && (
              <button
                type="button"
                data-testid="connection-sync-retry-button"
                disabled={syncStatus === "syncing"}
                onClick={() => void retrySyncNow()}
                className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-md border border-[var(--gs-border-strong)] px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" spin={syncStatus === "syncing"} />
                <span>立即重连</span>
              </button>
            )}
          </div>
        )}

        {/* Main Workspace */}
        <main
          className={
            activeTab === "global_home" ||
            activeTab === "chat" ||
            activeTab === "global_chat" ||
            activeTab === "capabilities"
              ? "gs-main-canvas flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden p-0"
              : "gs-main-canvas flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane p-3 sm:p-6 pb-[max(2rem,env(safe-area-inset-bottom,0px))]"
          }
        >
          <div
            key={activeTab}
            data-testid="main-view-stage"
            data-view-key={activeTab}
            className={
              activeTab === "global_home" ||
              activeTab === "chat" ||
              activeTab === "global_chat" ||
              activeTab === "capabilities"
                ? "gs-view-enter flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
                : "gs-view-enter min-w-0"
            }
          >
            <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
              {renderMainView()}
            </Suspense>
          </div>
        </main>
        </div>
      </div>

      {/* 自适应多标签右侧栏（非遮挡 flex 并排）+ 常驻极窄工具栏（仅内置浏览器与连接器） */}
      <RightDockHost />
      <RightDockUtilityRail />
      </div>
      <BottomStatusBar
        studioPlugins={studioPlugins}
        isMobileViewport={isMobileViewport}
        usage={subscriptionUsage}
        loading={subscriptionUsageLoading}
        error={subscriptionUsageError}
        open={quotaPopoverOpen}
        suppressHover={accountMenuOpen || mobileTopAccountMenuOpen || mobileDrawerOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setAccountMenuOpen(false);
            setMobileTopAccountMenuOpen(false);
            if (!subscriptionUsage && !subscriptionUsageLoading) {
              void refreshSubscriptionUsage(false);
            }
          }
          setQuotaPopoverOpen(nextOpen);
        }}
        onRefresh={refreshSubscriptionUsage}
        onClearCooldown={async (poolKey) => {
          await api.clearQuotaCooldown(poolKey);
          await refreshSubscriptionUsage(true);
        }}
        onOpenQuotaSettings={() =>
          openSettings("quotas", "subscription-quota-config")
        }
      />
      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingWizard />
        </Suspense>
      )}
      <CreateProjectModal />
      {addMemberModalProjectId && (
        <AddMemberModal
          open={Boolean(addMemberModalProjectId)}
          projectId={addMemberModalProjectId}
          projectName={projects.find((p) => p.id === addMemberModalProjectId)?.name}
          existingMembers={projectOrgSummaryByProject[addMemberModalProjectId]?.members ?? []}
          onClose={() => setAddMemberModalProjectId(null)}
        />
      )}
      <AccountSecurityModal />
      <Suspense fallback={null}>
        <LaunchWorkflowModal />
      </Suspense>
      <LanPairingApprovalToast />
      <NativeUpdateToast serverVersion={healthz?.serverVersion ?? null} />
      {mobileExitHintVisible && (
        <div
          data-testid="mobile-exit-toast"
          role="status"
          aria-live="polite"
          className="gs-surface-elevated gs-floating pointer-events-none fixed bottom-9 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--gs-border-strong)] px-3.5 py-1.5 text-xs font-medium text-[var(--gs-text)] lg:hidden"
        >
          再按一次返回退出 GameStudio
        </div>
      )}
      {showFrontendUpdateToast && (
        <div
          data-testid="frontend-update-toast"
          role="status"
          aria-live="polite"
          className="gs-surface-elevated gs-floating fixed bottom-9 right-4 z-40 flex items-center gap-2.5 rounded-xl border border-[var(--gs-border-strong)] px-3 py-2 text-xs"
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
      )}
      <MobileNavDrawer
        open={mobileDrawerOpen}
        onClose={() => {
          setMobileDrawerAccountMenuOpen(false);
          setMobileDrawerQuotaPopoverOpen(false);
          setMobileDrawerOpen(false);
        }}
        activeTab={activeTab}
        projectViewMode={projectViewMode}
        effectiveProjectId={effectiveProjectId}
        projects={projects}
        overviewByProjectId={overviewByProjectId}
        dagByProject={dagByProject}
        knowledgeCountByProject={knowledgeCountByProject}
        triageCount={triageCount}
        globalRunningCount={mobileGlobalRunningCount}
        connectionLabel={mobileConnectionLabel}
        canManageProjects={can("project_manage")}
        refreshingRuntime={refreshingRuntime}
        isProjectOutcomeUnread={isProjectOutcomeUnread}
        isProjectSubviewUnread={isProjectSubviewUnread}
        markProjectOutcomeSeen={markProjectOutcomeSeen}
        markProjectSubviewSeen={markProjectSubviewSeen}
        onOpenGlobalHome={() => {
          setActiveTab("global_home", { navigationMode: "peer" });
          clearNavigationBackTarget();
        }}
        onSelectGlobalTab={(tab) => {
          setActiveTab(tab, { navigationMode: "peer" });
          clearNavigationBackTarget();
        }}
        showMemberTemplates={orgFeatureFlags?.org_member_templates_v1 !== false}
        onOpenMemberTemplates={
          orgFeatureFlags?.org_member_templates_v1 !== false
            ? () => {
                setActiveTab("member_templates", { navigationMode: "peer" });
                clearNavigationBackTarget();
              }
            : undefined
        }
        orgSummaryByProject={projectOrgSummaryByProject}
        onSelectProjectChat={openProjectChat}
        onOpenProjectView={(projectId, mode) => {
          if (mode === "preview") {
            const targetProject = projects.find((item) => item.id === projectId);
            const href = buildGamePreviewHref(projectId);
            if (!openExternalLink?.(href, "chat")) {
              openRightDockPane?.({
                kind: "game_preview",
                singletonKey: `preview:${projectId}`,
                title: targetProject?.name ? `预览 · ${targetProject.name}` : undefined,
                payload: { projectId },
              });
            }
            return;
          }
          openProjectView(projectId, mode);
        }}
        onRefreshRuntime={() => void handleRefreshRuntime()}
        onCreateProject={() => openCreateProjectModal("idea")}
        displayName={user?.displayName || user?.username || "制作人"}
        displayInitial={displayInitial}
        avatarId={user?.avatarId}
        avatarUrl={user?.avatarUrl}
        username={user?.username || "producer"}
        roleLabel={roleLabel}
        mustChangePassword={Boolean(user?.mustChangePassword)}
        loadingData={loadingData}
        accountMenuOpen={mobileDrawerAccountMenuOpen}
        onAccountMenuOpenChange={setMobileDrawerAccountMenuOpen}
        quotaPopoverOpen={mobileDrawerQuotaPopoverOpen}
        onQuotaPopoverOpenChange={setMobileDrawerQuotaPopoverOpen}
        subscriptionUsage={subscriptionUsage}
        subscriptionUsageLoading={subscriptionUsageLoading}
        subscriptionUsageError={subscriptionUsageError}
        onRefreshSubscriptionUsage={refreshSubscriptionUsage}
        onClearQuotaCooldown={async (poolKey) => {
          await api.clearQuotaCooldown(poolKey);
          await refreshSubscriptionUsage(true);
        }}
        onOpenSettings={openSettings}
        onOpenAccountModal={() => setAccountModalOpen(true)}
        onRefreshAll={() => void refreshAll()}
        onReloadClientUi={handleReloadLatestWeb}
        onRestartServer={
          isLocalDesktopServer || can("governance_manage")
            ? () => void handleRestartServerFromMenu()
            : undefined
        }
        restartingServer={
          restartingBackendServer || serverRestartState.phase === "restarting"
        }
        onLogout={() => void logout()}
      />
    </div>
  );
}
