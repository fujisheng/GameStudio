import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  USER_PERMISSION_PRESETS,
  type CapabilityRunResult,
  type ChatQuote,
  type Discussion,
  type Member,
  type OnboardingState,
  type PatchOnboardingBody,
  type Project,
  type RoleProfile,
  type Runner,
  type ServerToWebEvent,
  type Skill,
  type StudioPluginRecord,
  type Task,
  type TaskDependency,
  type TranscriptEventKind,
  type User,
  type UserPermission,
  type WorkerLiveActivityProtocol,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
  type WorkflowRun,
  type WorkflowTemplate,
} from "@gamestudio/protocol";
import {
  api,
  ApiError,
  subscribeUnauthorizedApi,
  type BlockerInboxItem,
  type DispatchMessage,
  type DispatchOverview,
  type GateInboxItem,
  type GlobalChatItem,
  type HealthzStatus,
  type LanDiscoveryStatusResponse,
  type LanPairingRequestPublic,
  type LockSnapshot,
  type ProjectDispatchThread,
  type RunnerTokenInfo,
  type RuntimeStatus,
  type StudioSettings,
  type SubscriptionUsageSummary,
} from "./api";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_STUDIO_THEME_ID,
  getStudioTheme,
  resolveStudioThemeId,
  type StudioThemeId,
  type StudioThemePreset,
} from "./themes";
import {
  applyStudioThemeAttributes,
  readInitialLastThemeByMode,
  readInitialStudioThemeId,
  STUDIO_LAST_DARK_THEME_KEY,
  STUDIO_LAST_LIGHT_THEME_KEY,
  STUDIO_THEME_ID_KEY,
  STUDIO_THEME_VERSION,
  STUDIO_THEME_VERSION_KEY,
} from "./theme-tokens";
import {
  clearLegacyMarkdownPluginOverrides,
  collectPendingLegacyMarkdownPluginMigrations,
  defaultMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
} from "./markdown-plugins/registry";
import {
  useNotificationsEnabled,
  writeNotificationsEnabled,
} from "./v3/native-notifications";
import {
  applyStudioTypographyAttributes,
  DEFAULT_STUDIO_TYPOGRAPHY,
  normalizeStudioTypography,
  persistStudioTypography,
  readInitialStudioTypography,
  type StudioTypographySettings,
} from "./typography";
import {
  subscribePrefersReducedMotion,
  syncReducedMotionAttribute,
} from "./motion";
import { GS_WEB_UPDATE_READY_EVENT } from "./web-build";
import { triggerGuardedChunkReload } from "./lazy-with-retry";
import {
  normalizeSettingsSection,
  type SettingsSection,
} from "./settings-catalog";
import {
  bootstrapDesktopRuntime,
  ensureDesktopLocalServer,
  stopStaleDesktopServerAndRetry as stopStaleDesktopServerAndRetryRuntime,
  type DesktopStaleServerInfo,
  getAppSessionToken,
  getDesktopPlatform,
  getRelayAccessToken,
  isCapacitorRuntime,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalLoopbackServerUrl,
  isNativeAppRuntime,
  isTauriRuntime,
  isWindowsElectronRuntime,
  reloadClientUiOnly,
  restartDesktopLocalServer,
  sendNativeNotification,
  setAppSessionToken,
  setServerBaseUrl,
  subscribeAppLifecycle,
  subscribeDesktopServerRecovered,
  syncDocumentThemeMeta,
  syncNativeBadge,
  syncWindowAppearance,
} from "./runtime";
import {
  formatServerRestartBannerCopy,
  INITIAL_SERVER_RESTART_STATE,
  waitForServerRestartRecovery,
  type ServerRestartBannerState,
} from "./server-restart";
import {
  clearWorkspaceSnapshots,
  patchCachedProjectDispatchDecision,
  readPersistedSelectedProjectId,
  readWorkspaceSnapshot,
  writePersistedSelectedProjectId,
  writeWorkspaceSnapshot,
} from "./workspace-snapshot";
import { getAllProjectsInlineState } from "./v3/workspace-scope";
import {
  activateRelayChannel,
  getActiveConnectionChannel,
  getSavedLanProfile,
  getSavedRelayBackup,
  resolvePreferredConnection,
  type ConnectionChannel,
  type ConnectionResolution,
} from "./lan-discovery";
import { appendPendingChatQuote } from "./chat-quotes-ui";
import {
  type ExecutionDrawerScope,
  type ExecutionDrawerTab,
} from "./execution-drawer-state";
import {
  defaultRightDockPaneRegistry,
  INITIAL_RIGHT_DOCK_STATE,
  resolveRightDockPaneScope,
  resolveSingletonKeyForOpen,
  RightDockActionsContext,
  rightDockReducer,
  type ExternalLinkSurface,
  type OpenRightDockPaneInput,
  type RightDockActionsContextValue,
  type RightDockTab,
} from "./right-dock";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveLinkHandler,
  resolvePluginIdForRightDockTab,
  setPluginUtilityBadge,
  resolveRightDockOpenInputForToolPlugin,
  type PluginLinkSurface,
} from "./plugins";
import {
  consumeTopBackOverlay,
} from "./back-overlay-registry";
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
  type MobileSubPane,
  type NavigationDrawerSnapshot,
  type NavigationHistoryState,
  type NavigationLocation,
  type NavigationSnapshot,
  type NavigationTrigger,
} from "./navigation-history";
import {
  buildProjectSubviewSignals,
  getSidebarSeenStorageKey,
  isProjectSubviewUnread as checkProjectSubviewUnread,
  markProjectSubviewSeen as computeMarkedProjectSubviewSeen,
  readSidebarSeenState,
  reconcileSidebarSeenState,
  writeSidebarSeenState,
  type ActiveProjectSubviewTarget,
  type ProjectSubviewKey,
  type ProjectSubviewSignalsMap,
  type SidebarSeenState,
  type SubviewChannelSignals,
} from "./sidebar-unread";
import { StudioWsClient, type WsConnectionStatus } from "./ws";
import { createDefaultBuiltinPluginRecords } from "./plugins";
import {
  buildGlobalOutcomeFingerprint,
  buildProjectOutcomeFingerprint,
  createEmptyCompletionSeenState,
  getCompletionSeenStorageKey,
  GLOBAL_OUTCOME_KEY,
  isCompletedJobUnread as checkCompletedJobUnread,
  isProjectOutcomeUnread as checkProjectOutcomeUnread,
  markCompletedJobSeen as computeMarkedCompletedJobSeen,
  markProjectOutcomeSeen as computeMarkedProjectOutcomeSeen,
  readCompletionSeenState,
  reconcileCompletedJobsSeenState,
  reconcileCompletionSeenState,
  writeCompletionSeenState,
  type ActiveCompletionViewTarget,
  type CompletedJobRef,
  type CompletionSeenState,
  type ProjectOutcomeSignalsMap,
} from "./status-signals";
import {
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
  readCol1DefaultMode,
  readPersistedLeftSidebarWidth,
  readPersistedRightPanelWidth,
  readPersistedSpatialLayoutV5,
  resolveEffectivePanelWidths,
  type ResolvedSpatialLayoutV5,
  resolveSpatialLayoutV5,
  RIGHT_PANEL_WIDTH_STORAGE_KEY,
  setCol1UserExpanded,
  setCol2UserOpen,
  setCol2WidthPref,
  setCol4WidthPref,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
  type SpatialLayoutStateV5,
  toggleCol1UserExpanded,
  toggleCol2UserOpen,
  writeCol1DefaultMode,
  writePersistedSpatialLayoutV5,
} from "./panel-layout";
import {
  isMobileLandingContext,
  MOBILE_HOME_MIGRATION_KEY,
  resolveInitialStudioTab,
} from "./mobile-navigation";
import {
  normalizeLegacyProjectViewMode,
  normalizeWorkDetailSubTabForLegacy,
  parseStartupDeepLink,
  readArchivedProjectIds,
  readStartupPreference,
  resolveStartupLocation,
  type StandaloneWorkView,
  type WorkDetailTargetSubTab,
} from "./v3/workspace-state";
import { selectDocsWikiPath } from "./v3/docs-col2-store";
import { setWorkCol2SelectedItemId, setWorkDetailSubTab } from "./v3/work-col2-store";

export interface PendingWorkRouteTarget {
  nonce: number;
  projectId: string;
  workItemId?: string | null;
  subTab?: WorkDetailTargetSubTab | null;
  standaloneReportId?: string | null;
  standaloneWorkView?: StandaloneWorkView;
  creativePlanId?: string | null;
}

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
};

export type StudioTab =
  | "chat"
  | "global_home"
  | "global_board"
  | "global_chat"
  | "triage"
  | "settings"
  | "dashboard"
  | "studio"
  | "discussions"
  | "inbox"
  | "board"
  | "chats"
  | "capabilities"
  | "member_templates"
  | "workflows"
  | "users"
  | "nodes";
export type { ExecutionDrawerTab };
export type ProjectViewMode =
  | "overview"
  | "comm"
  | "chat"
  | "board"
  | "reports"
  | "knowledge"
  | "skills"
  | "preview"
  | "team";

function toProjectSubviewKey(mode: ProjectViewMode): ProjectSubviewKey {
  if (mode === "overview") return "board";
  if (mode === "comm") return "chat";
  return mode;
}
export type StudioTheme = "light" | "dark";
export type SendShortcutMode = "enter" | "mod_enter";
export type GovernanceSection = "runners" | "projects" | "skills" | "roles";
export type { SettingsSection } from "./settings-catalog";
export type AuthStatus = "loading" | "unauthenticated" | "authenticated";
export type SyncStatus = "idle" | "syncing" | "error";

export interface TranscriptDeltaEntry {
  runId: string;
  taskId: string;
  seq: number;
  eventKind: TranscriptEventKind;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  payload?: Record<string, unknown>;
  ts: number;
}

export interface DiscussionDeltaEntry {
  discussionId: string;
  runId: string;
  seq: number;
  eventKind: TranscriptEventKind;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  payload?: Record<string, unknown>;
  ts: number;
}

export interface LaunchWorkflowModalState {
  open: boolean;
  projectId?: string;
  templateId?: string;
  title?: string;
  goalMd?: string;
  sourceDiscussionId?: string | null;
}

export interface ProjectDagState {
  tasks: Task[];
  dependencies: TaskDependency[];
}

function checkUserPermission(
  user: User | null,
  permission: UserPermission,
  projectId?: string,
): boolean {
  if (!user || !user.isActive) {
    return false;
  }
  if (user.role === "admin") {
    return true;
  }

  const fallbackPerms: UserPermission[] =
    user.role === "producer"
      ? [...USER_PERMISSION_PRESETS.producer.permissions]
      : [...USER_PERMISSION_PRESETS.collaborator.permissions];
  const basePerms = user.permissions ?? fallbackPerms;

  if (projectId && projectId !== "all") {
    const allProjects = user.allProjects ?? user.role === "producer";
    const entry = (user.projectAccess ?? []).find((a) => a.projectId === projectId);
    if (!allProjects && !entry) {
      return false;
    }
    if (entry?.permissionsOverride && entry.permissionsOverride.length > 0) {
      return entry.permissionsOverride.includes(permission);
    }
  }

  return basePerms.includes(permission);
}

export { createDefaultBuiltinPluginRecords };

export interface LiveWorkerActivitySnapshot {
  projectId: string;
  ticketId: string;
  activity: WorkerLiveActivityProtocol;
  latestSnippet: string | null;
  updatedAt: number;
}

function summarizeStreamEntrySnippet(entry: WorkerStreamEntry): string | null {
  if (entry.kind === "tool_call") {
    const target = entry.toolInputSummary?.trim() || "";
    const title = entry.toolTitle?.trim() || "";
    const desc = [title, target].filter(Boolean).join(" ").trim();
    return desc ? desc.slice(0, 80) : null;
  }
  if (entry.kind === "assistant_message" || entry.kind === "progress_report") {
    const clean = entry.body.replace(/\s+/g, " ").trim();
    return clean ? clean.slice(0, 80) : null;
  }
  if (entry.kind === "thinking") {
    const clean = entry.body.replace(/\s+/g, " ").trim();
    return clean ? clean.slice(0, 64) : null;
  }
  return null;
}

export interface StudioContextValue {
  authStatus: AuthStatus;
  user: User | null;
  setUser: (user: User | null) => void;
  can: (permission: UserPermission, projectId?: string) => boolean;
  producerMemberId: string | null;
  currentMemberId: string | null;
  orgFeatureFlags: {
    org_member_templates_v1: boolean;
    org_work_items_board_v1: boolean;
    org_gantt_view_v1: boolean;
    org_memory_freshness_v1?: boolean;
    org_multi_bot_v1?: boolean;
    org_cross_project_v1?: boolean;
  };
  workItemsVersionByProject: Record<string, number>;
  orgMembersVersionByProject: Record<string, number>;
  orgMessagesVersionByProject: Record<string, number>;
  orgTurnsVersionByProject: Record<string, number>;
  orgInboxVersion: number;
  unreadOrgMentions: number;
  bumpWorkItemsVersion: (projectId: string) => void;
  bumpOrgMembersVersion: (projectId: string) => void;
  bumpOrgMessagesVersion: (projectId: string) => void;
  refreshOrgFeatureFlags: () => Promise<void>;
  wsStatus: WsConnectionStatus;
  theme: StudioTheme;
  toggleTheme: () => void;
  studioThemeId: StudioThemeId;
  studioTheme: StudioThemePreset;
  setStudioTheme: (themeId: StudioThemeId) => void;
  resetStudioTheme: () => void;
  palette: StudioThemeId;
  setPalette: (palette: StudioThemeId) => void;
  resetPalette: () => void;
  typography: StudioTypographySettings;
  setTypography: (patch: Partial<StudioTypographySettings>) => void;
  resetTypography: () => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (value: boolean) => void;
  sendShortcut: SendShortcutMode;
  setSendShortcut: (mode: SendShortcutMode) => void;
  rightPanelWidth: number;
  setRightPanelWidth: (width: number) => void;
  resetRightPanelWidth: () => void;
  leftSidebarWidth: number;
  setLeftSidebarWidth: (width: number) => void;
  resetLeftSidebarWidth: () => void;
  leftSidebarCollapsed: boolean;
  setLeftSidebarCollapsed: (next: boolean | ((prev: boolean) => boolean)) => void;
  effectiveLeftSidebarWidth: number;
  effectiveRightPanelWidth: number;
  leftSidebarMaxAllowed: number;
  rightPanelMaxAllowed: number;
  spatialLayout: SpatialLayoutStateV5;
  resolvedSpatialLayout: ResolvedSpatialLayoutV5;
  col1Mode: Col1Mode;
  col1DefaultMode: Col1Mode;
  setCol1DefaultMode: (mode: Col1Mode) => void;
  col1UserPrefExpanded: boolean;
  setCol1Expanded: (next: boolean | ((prev: boolean) => boolean)) => void;
  toggleCol1Mode: () => void;
  col2Open: boolean;
  col2UserPrefOpen: boolean;
  setCol2Open: (next: boolean | ((prev: boolean) => boolean)) => void;
  toggleCol2Open: () => void;
  effectiveCol1Width: number;
  effectiveCol2Width: number;
  col2MaxAllowed: number;
  setCol2Width: (width: number) => void;
  resetCol2Width: () => void;
  activeTab: StudioTab;
  setActiveTab: (
    tab: StudioTab | ((prev: StudioTab) => StudioTab),
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
  governanceSection: GovernanceSection;
  setGovernanceSection: (section: GovernanceSection) => void;
  navigateGovernance: (section: GovernanceSection) => void;
  selectedProjectId: "all" | string;
  setSelectedProjectId: (projectId: "all" | string) => void;
  projects: Project[];
  inbox: { blockers: BlockerInboxItem[]; gates: GateInboxItem[] };
  dagByProject: Record<string, ProjectDagState>;
  chats: GlobalChatItem[];
  runners: Runner[];
  locks: LockSnapshot;
  runnerTokens: RunnerTokenInfo[];
  skills: Skill[];
  roles: RoleProfile[];
  members: Member[];
  users: User[];
  workflowTemplates: WorkflowTemplate[];
  workflowRuns: WorkflowRun[];
  discussions: Discussion[];
  discussionDeltasById: Record<string, DiscussionDeltaEntry[]>;
  discussionVersionById: Record<string, number>;
  selectedDiscussionId: string | null;
  setSelectedDiscussionId: (id: string | null) => void;
  createProjectModalOpen: boolean;
  setCreateProjectModalOpen: (open: boolean) => void;
  createProjectModalTab: "idea" | "import";
  setCreateProjectModalTab: (tab: "idea" | "import") => void;
  openCreateProjectModal: (initialTab?: "idea" | "import") => void;
  accountModalOpen: boolean;
  setAccountModalOpen: (open: boolean) => void;
  onboardingState: OnboardingState | null;
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  refreshOnboarding: () => Promise<OnboardingState | null>;
  updateOnboarding: (patch: PatchOnboardingBody) => Promise<OnboardingState | null>;
  reopenOnboarding: () => Promise<void>;
  launchWorkflowModalState: LaunchWorkflowModalState;
  setLaunchWorkflowModalState: (state: LaunchWorkflowModalState) => void;
  transcriptDeltasByRun: Record<string, TranscriptDeltaEntry[]>;
  selectedChatTaskId: string | null;
  setSelectedChatTaskId: (taskId: string | null) => void;
  activeInspectorTaskId: string | null;
  setActiveInspectorTaskId: (taskId: string | null) => void;
  taskDetailsVersion: number;
  taskVersionById: Record<string, number>;
  settledRunIds: Record<string, boolean>;
  loadingData: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  retrySyncNow: () => Promise<void>;
  serverRestartState: ServerRestartBannerState;
  healthz: HealthzStatus | null;
  refreshHealthz: (force?: boolean) => Promise<HealthzStatus | null>;
  triggerServerRestart: (
    reason?: string,
    options?: { mode?: "immediate" | "drain"; drainTimeoutMs?: number },
  ) => Promise<{
    ok: boolean;
    message: string;
    activeTasksCount: number;
  }>;
  triggerSelfRebuildAndRestart: (options?: {
    reason?: string;
    mode?: "immediate" | "drain";
  }) => Promise<{
    ok: boolean;
    message: string;
    phase: "restarting" | "build_failed" | "restart_unsupported";
    buildOutput?: string;
  }>;
  triggerClientUiReload: () => Promise<void>;
  login: (password: string, username?: string) => Promise<void>;
  loginWithSessionToken: (params: {
    sessionToken: string;
    user: User;
    producerMemberId: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  authNotice: string | null;
  clearAuthNotice: () => void;
  desktopServerStatusNotice: string | null;
  desktopServerError: string | null;
  desktopServerLogPath: string | null;
  desktopLaunchLogPath: string | null;
  desktopStaleServer: DesktopStaleServerInfo | null;
  desktopServerCorsBlocked: boolean;
  localServerRecoveredSeq: number;
  retryDesktopLocalServer: () => Promise<boolean>;
  stopStaleDesktopServerAndRetry: () => Promise<boolean>;
  connectionChannel: ConnectionChannel;
  connectionSwitching: boolean;
  switchConnectionChannel: (
    mode: "auto" | "lan" | "relay",
  ) => Promise<ConnectionResolution>;
  lanDiscoveryStatus: LanDiscoveryStatusResponse | null;
  pendingLanPairings: LanPairingRequestPublic[];
  refreshLanDiscoveryStatus: () => Promise<void>;
  approveLanPairing: (requestId: string) => Promise<void>;
  rejectLanPairing: (requestId: string) => Promise<void>;
  revokePairedDevice: (deviceRecordId: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshInbox: () => Promise<void>;
  refreshProjectDag: (projectId: string) => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshNodesAndLocks: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  refreshWorkflows: () => Promise<void>;
  refreshDiscussions: () => Promise<void>;
  refreshUsers: () => Promise<void>;
  openTaskChat: (taskId: string) => void;
  openTaskInspector: (taskId: string) => void;
  openDiscussion: (discussionId: string) => void;
  openGameStudio: (projectId: string, discussionId?: string) => void;
  runtimeStatus: RuntimeStatus | null;
  studioSettings: StudioSettings | null;
  setStudioSettingsSnapshot: (settings: StudioSettings) => void;
  studioPlugins: StudioPluginRecord[];
  refreshStudioPlugins: () => Promise<void>;
  setStudioPluginsSnapshot: (plugins: StudioPluginRecord[]) => void;
  subscriptionUsage: SubscriptionUsageSummary | null;
  subscriptionUsageLoading: boolean;
  subscriptionUsageError: string | null;
  refreshSubscriptionUsage: (forceRefresh?: boolean) => Promise<void>;
  setSubscriptionUsageSnapshot: (usage: SubscriptionUsageSummary) => void;
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  settingsAnchorId: string | null;
  clearSettingsAnchorId: () => void;
  openSettings: (section?: SettingsSection, anchorId?: string | null) => void;
  navigationBackTarget: NavigationLocation | null;
  anyNavigationBackTarget: NavigationLocation | null;
  canGoBackNavigation: boolean;
  canGoForwardNavigation: boolean;
  goBackNavigation: (options?: { fromPopstate?: boolean }) => void;
  goForwardNavigation: (options?: { fromPopstate?: boolean }) => void;
  clearNavigationBackTarget: () => void;
  dispatchOverview: DispatchOverview;
  dispatchVersionByProject: Record<string, number>;
  globalBoardVersion: number;
  globalDispatchVersion: number;
  bumpGlobalDispatchVersion: () => void;
  pendingGlobalMentionProjectIds: string[];
  setPendingGlobalMentionProjectIds: (ids: string[]) => void;
  openGlobalChatWithProjects: (projectIds: string[]) => void;
  queuedChatQuotesByProject: Record<string, ChatQuote[]>;
  stageQuoteToProjectChat: (
    projectId: string,
    quote: ChatQuote,
    options?: { navigateToChat?: boolean },
  ) => void;
  consumeQueuedProjectChatQuotes: (projectId: string) => ChatQuote[];
  queuedGlobalChatQuotes: ChatQuote[];
  stageQuoteToGlobalChat: (
    quote: ChatQuote,
    options?: { navigateToChat?: boolean },
  ) => void;
  consumeQueuedGlobalChatQuotes: () => ChatQuote[];
  rightDockOpen: boolean;
  rightDockTabs: ReadonlyArray<RightDockTab>;
  activeRightDockTabId: string | null;
  activeRightDockTab: RightDockTab | null;
  rightDockWide: boolean;
  openRightDockPane: <TPayload = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TPayload>,
  ) => string;
  activateRightDockTab: (tabId: string) => void;
  closeRightDockTab: (tabId: string) => void;
  closeAllRightDockTabs: () => void;
  openRightDock: () => void;
  closeRightDock: () => void;
  toggleRightDock: (
    fallbackPane?: OpenRightDockPaneInput,
    options?: { forceFallback?: boolean },
  ) => void;
  setRightDockWide: (wide: boolean) => void;
  toggleRightDockWide: () => void;
  popRightDockEscape: () => "pop_child_tab" | "collapse_dock" | "none";
  reconcileRightDockProjectScope: (
    projectId: string | null,
    projectName?: string | null,
  ) => void;
  switchProjectPreservingView: (
    projectId: string,
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
  updateRightDockTab: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
  executionDrawerOpen: boolean;
  executionDrawerTab: ExecutionDrawerTab;
  selectedExecutionJobId: string | null;
  selectedExecutionCapsuleId: string | null;
  selectedExecutionProjectId: string | null;
  executionDrawerScope: ExecutionDrawerScope;
  selectedExecutionDiffFilePath: string | null;
  openExecutionDrawer: (
    tab?: ExecutionDrawerTab,
    jobId?: string | null,
    capsuleMessageId?: string | null,
    projectId?: string | null,
    scope?: ExecutionDrawerScope,
  ) => void;
  openReportFileDiff: (
    taskId: string,
    filePath: string,
    projectId?: string | null,
  ) => void;
  clearReportFileDiff: () => void;
  toggleExecutionDrawer: (
    tab?: ExecutionDrawerTab,
    defaultScope?: ExecutionDrawerScope,
  ) => void;
  closeExecutionDrawer: () => void;
  activePluginDock: {
    pluginId: string;
    expanded: boolean;
    payload: Record<string, unknown> | null;
  } | null;
  openPluginDock: (
    pluginId: string,
    payload?: Record<string, unknown> | null,
  ) => void;
  closePluginDock: () => void;
  togglePluginDock: (
    pluginId: string,
    payload?: Record<string, unknown> | null,
  ) => void;
  togglePluginDockExpanded: () => void;
  activeCapabilityRun: CapabilityRunResult | null;
  setActiveCapabilityRun: (run: CapabilityRunResult | null) => void;
  projectViewMode: ProjectViewMode;
  setProjectViewMode: (mode: ProjectViewMode) => void;
  selectedKnowledgePath: string | null;
  setSelectedKnowledgePath: (path: string | null) => void;
  knowledgeMobilePane: MobileSubPane;
  setKnowledgeMobilePane: (pane: MobileSubPane) => void;
  knowledgeNavNonce: number;
  openKnowledgeDoc: (
    filePath: string,
    projectId?: string,
    options?: { navigationMode?: NavigationTrigger; target?: "center" | "right_dock" },
  ) => void;
  selectedTaskReportId: string | null;
  setSelectedTaskReportId: (taskId: string | null) => void;
  selectedCreativePlanId: string | null;
  setSelectedCreativePlanId: (planId: string | null) => void;
  selectedExecutionPlanId: string | null;
  setSelectedExecutionPlanId: (planId: string | null) => void;
  creativeReportsNavNonce: number;
  openCreativeReport: (
    planId: string,
    projectId?: string,
    options?: {
      mode?: "drawer" | "fullpage";
      navigationMode?: NavigationTrigger;
      workItemId?: string | null;
    },
  ) => void;
  reportsMobilePane: MobileSubPane;
  setReportsMobilePane: (pane: MobileSubPane) => void;
  reportsNavNonce: number;
  openTaskReport: (
    taskId: string | null,
    projectId?: string,
    options?: {
      navigationMode?: NavigationTrigger;
      target?: "center" | "right_dock";
      workItemId?: string | null;
    },
  ) => void;
  pendingWorkRouteTarget: PendingWorkRouteTarget | null;
  clearPendingWorkRouteTarget: (nonce?: number) => void;
  selectedCapabilityId: string | null;
  setSelectedCapabilityId: (id: string | null) => void;
  capabilitiesMobilePane: MobileSubPane;
  setCapabilitiesMobilePane: (pane: MobileSubPane) => void;
  capabilitiesNavNonce: number;
  enterMobileSubPane: (
    view: "knowledge" | "reports" | "capabilities",
    itemId?: string | null,
  ) => void;
  exitMobileSubPane: (view: "knowledge" | "reports" | "capabilities") => void;
  openProjectView: (
    projectId: string,
    mode: ProjectViewMode,
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
  knowledgeCountByProject: Record<string, number>;
  setProjectKnowledgeCount: (projectId: string, count: number) => void;
  reportProjectSubviewSignals: (
    projectId: string,
    signals: Partial<Record<ProjectViewMode, SubviewChannelSignals>>,
  ) => void;
  isProjectSubviewUnread: (projectId: string, viewMode: ProjectViewMode) => boolean;
  markProjectSubviewSeen: (projectId: string, viewMode: ProjectViewMode) => void;
  isProjectOutcomeUnread: (projectId: string) => boolean;
  isGlobalOutcomeUnread: boolean;
  markProjectOutcomeSeen: (projectId: string) => void;
  markGlobalOutcomeSeen: () => void;
  reportCompletedJobsSnapshot: (
    projectId: string,
    jobs: ReadonlyArray<CompletedJobRef>,
    viewedJobId?: string | null,
  ) => void;
  isCompletedJobUnread: (projectId: string, job: CompletedJobRef) => boolean;
  markCompletedJobSeen: (projectId: string, job: CompletedJobRef) => void;
  bumpProjectDispatchVersion: (projectId: string) => void;
  markDecisionResolved: (
    projectId: string,
    messageId: string,
    updatedMessage?: DispatchMessage | null,
    updatedThread?: ProjectDispatchThread | null,
  ) => void;
  refreshRuntimeAndDispatch: (options?: {
    forceRefreshRuntime?: boolean;
  }) => Promise<void>;
  openProjectChat: (
    projectId: string,
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
  clearTranscriptDeltas: (runId: string, upToSeq?: number) => void;
  clearDiscussionDeltas: (discussionId: string) => void;
  liveWorkerActivityByTicketId: Record<string, LiveWorkerActivitySnapshot>;
  focusedWorkerSessionJobId: string | null;
  focusedWorkerSessionProjectId?: string | null;
  workerSessionReturnView: ProjectViewMode | null;
  activeWorkerSessionHeader: ActiveWorkerSessionHeaderContext | null;
  setActiveWorkerSessionHeader: (
    next: ActiveWorkerSessionHeaderContext | null,
  ) => void;
  openWorkerLiveSession: (
    jobId: string,
    options?: {
      projectId?: string;
      returnView?: ProjectViewMode;
      replace?: boolean;
      navigationMode?: NavigationTrigger;
      target?: "right_dock" | "center";
    },
  ) => void;
  closeWorkerLiveSession: () => void;
  subscribeWorkerStream: (
    ticketId: string,
    listener: (ev: {
      projectId: string;
      ticketId: string;
      assignmentId?: string | null;
      entry: WorkerStreamEntry;
      liveActivity?: WorkerLiveActivityProtocol | null;
      ts: number;
    }) => void,
  ) => () => void;
}

export interface ActiveWorkerSessionHeaderActions {
  onSelectAssignment: (assignmentId: string | null) => void;
  onStop?: () => Promise<void> | void;
  onRetry?: () => Promise<void> | void;
  onDockRight: () => void;
}

export interface ActiveWorkerSessionHeaderContext {
  projectId: string;
  projectName?: string | null;
  jobId: string;
  taskTitle: string;
  roleLabel: string;
  status: string;
  canStop: boolean;
  canRetry: boolean;
  busyAction: boolean;
  siblingJobs: Array<{
    id: string;
    roleLabel: string;
    taskTitle: string;
    status: string;
  }>;
  workers: WorkerSessionSummary[];
  selectedAssignmentId: string | null;
  actionsRef: { current: ActiveWorkerSessionHeaderActions };
}

export const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const [authStatus, setAuthStatusState] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [producerMemberId, setProducerMemberId] = useState<string | null>(null);
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null);
  const [orgFeatureFlags, setOrgFeatureFlags] = useState({
    org_member_templates_v1: true,
    org_work_items_board_v1: true,
    org_gantt_view_v1: true,
    org_memory_freshness_v1: true,
    org_multi_bot_v1: true,
    org_cross_project_v1: true,
  });
  const [workItemsVersionByProject, setWorkItemsVersionByProject] = useState<
    Record<string, number>
  >({});
  const [orgMembersVersionByProject, setOrgMembersVersionByProject] = useState<
    Record<string, number>
  >({});
  const [orgMessagesVersionByProject, setOrgMessagesVersionByProject] = useState<
    Record<string, number>
  >({});
  const [orgTurnsVersionByProject, setOrgTurnsVersionByProject] = useState<
    Record<string, number>
  >({});
  const [orgInboxVersion, setOrgInboxVersion] = useState(0);
  const [unreadOrgMentions, setUnreadOrgMentions] = useState(0);
  const bumpWorkItemsVersion = useCallback((projectId: string) => {
    setWorkItemsVersionByProject((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] ?? 0) + 1,
    }));
  }, []);
  const bumpOrgMembersVersion = useCallback((projectId: string) => {
    setOrgMembersVersionByProject((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] ?? 0) + 1,
    }));
  }, []);
  const bumpOrgMessagesVersion = useCallback((projectId: string) => {
    setOrgMessagesVersionByProject((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] ?? 0) + 1,
    }));
  }, []);
  const refreshOrgFeatureFlags = useCallback(async () => {
    try {
      const res = await api.getOrgFeatureFlags();
      if (res?.featureFlags) {
        setOrgFeatureFlags(res.featureFlags);
      }
    } catch {
      // Keep current flags on transient network error
    }
  }, []);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [desktopServerStatusNotice, setDesktopServerStatusNotice] = useState<string | null>(
    null,
  );
  const [serverRestartState, setServerRestartState] =
    useState<ServerRestartBannerState>(INITIAL_SERVER_RESTART_STATE);
  const [healthz, setHealthz] = useState<HealthzStatus | null>(null);
  const healthzRef = useRef<HealthzStatus | null>(null);
  const lastHealthzFetchAtRef = useRef<number>(0);
  const serverRestartAbortRef = useRef<AbortController | null>(null);
  const serverRestartClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [desktopServerError, setDesktopServerError] = useState<string | null>(null);
  const [desktopServerLogPath, setDesktopServerLogPath] = useState<string | null>(null);
  const [desktopLaunchLogPath, setDesktopLaunchLogPath] = useState<string | null>(null);
  const [desktopStaleServer, setDesktopStaleServer] =
    useState<DesktopStaleServerInfo | null>(null);
  const [desktopServerCorsBlocked, setDesktopServerCorsBlocked] = useState(false);
  const desktopServerErrorRef = useRef<string | null>(null);
  const desktopServerLogPathRef = useRef<string | null>(null);
  const desktopStaleServerRef = useRef<DesktopStaleServerInfo | null>(null);
  const [localServerRecoveredSeq, setLocalServerRecoveredSeq] = useState(0);
  const [connectionChannel, setConnectionChannel] = useState<ConnectionChannel>(
    () => getActiveConnectionChannel(),
  );
  const [connectionSwitching, setConnectionSwitching] = useState(false);
  const [lanDiscoveryStatus, setLanDiscoveryStatus] =
    useState<LanDiscoveryStatusResponse | null>(null);
  const prevLanPendingCountRef = useRef<number | null>(null);
  const lastDesktopServerWakeAtRef = useRef<number>(0);
  const unauthorizedProbeInFlightRef = useRef<Promise<void> | null>(null);
  const workerStreamListenersRef = useRef<
    Map<
      string,
      Set<
        (ev: {
          projectId: string;
          ticketId: string;
          assignmentId?: string | null;
          entry: WorkerStreamEntry;
          liveActivity?: WorkerLiveActivityProtocol | null;
          ts: number;
        }) => void
      >
    >
  >(new Map());
  const [studioThemeId, setStudioThemeIdState] = useState<StudioThemeId>(() => {
    try {
      return readInitialStudioThemeId(window.localStorage);
    } catch {
      return DEFAULT_STUDIO_THEME_ID;
    }
  });
  const [lastDarkThemeId, setLastDarkThemeId] = useState<StudioThemeId>(() => {
    try {
      return readInitialLastThemeByMode(window.localStorage, "dark");
    } catch {
      return DEFAULT_DARK_THEME_ID;
    }
  });
  const [lastLightThemeId, setLastLightThemeId] = useState<StudioThemeId>(() => {
    try {
      return readInitialLastThemeByMode(window.localStorage, "light");
    } catch {
      return DEFAULT_LIGHT_THEME_ID;
    }
  });
  const studioTheme = useMemo(
    () => getStudioTheme(studioThemeId),
    [studioThemeId],
  );
  const theme: StudioTheme = studioTheme.mode;
  const palette: StudioThemeId = studioThemeId;
  const [typography, setTypographyState] = useState<StudioTypographySettings>(() => {
    try {
      return readInitialStudioTypography(window.localStorage);
    } catch {
      return { ...DEFAULT_STUDIO_TYPOGRAPHY };
    }
  });
  const notificationsEnabled = useNotificationsEnabled();
  const [sendShortcut, setSendShortcutState] = useState<SendShortcutMode>(
    () => {
      try {
        const saved = window.localStorage.getItem("gamestudio_send_shortcut");
        return saved === "mod_enter" ? "mod_enter" : "enter";
      } catch {
        return "enter";
      }
    },
  );
  const [col1DefaultMode, setCol1DefaultModeState] = useState<Col1Mode>(() =>
    readCol1DefaultMode(),
  );
  const [spatialLayoutBase, setSpatialLayoutBase] = useState<SpatialLayoutStateV5>(
    () => {
      try {
        const defaultCol1Mode = readCol1DefaultMode();
        const defaultExpanded = defaultCol1Mode === "expanded";
        const hasV5 =
          typeof window !== "undefined" &&
          Boolean(window.localStorage.getItem(SPATIAL_LAYOUT_V5_STORAGE_KEY));
        if (hasV5) {
          return readPersistedSpatialLayoutV5(
            undefined,
            isWindowsElectronRuntime(),
          );
        }
        return {
          ...DEFAULT_SPATIAL_LAYOUT_V5,
          col1Mode: defaultCol1Mode,
          col1UserPrefExpanded: defaultExpanded,
          col2Open: true,
          col2UserPrefOpen: true,
          col2DesiredWidth: readPersistedLeftSidebarWidth(),
          col4DesiredWidth: readPersistedRightPanelWidth(),
        };
      } catch {
        return { ...DEFAULT_SPATIAL_LAYOUT_V5 };
      }
    },
  );
  const rightPanelWidth = spatialLayoutBase.col4DesiredWidth;
  const leftSidebarWidth = spatialLayoutBase.col2DesiredWidth;
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1360,
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const syncWidth = () => {
      setViewportWidth(window.innerWidth);
    };
    syncWidth();
    window.addEventListener("resize", syncWidth);
    return () => {
      window.removeEventListener("resize", syncWidth);
    };
  }, []);

  useEffect(() => {
    return subscribePrefersReducedMotion(syncReducedMotionAttribute);
  }, []);

  useEffect(() => {
    const bgHex = studioTheme.tokens.bg;
    if (typeof document !== "undefined") {
      applyStudioThemeAttributes(document.documentElement, studioThemeId);
      document.documentElement.dataset.desktop = isDesktopRuntime()
        ? "true"
        : "false";
      document.documentElement.dataset.desktopShell = isElectronRuntime()
        ? "electron"
        : isTauriRuntime()
          ? "tauri"
          : "none";
      document.documentElement.dataset.desktopPlatform = getDesktopPlatform();
      syncDocumentThemeMeta(studioTheme.mode, bgHex);
    }
    const titleBarBgHex = isWindowsElectronRuntime()
      ? authStatus === "unauthenticated"
        ? studioTheme.tokens.bg
        : studioTheme.tokens.rail ?? studioTheme.tokens.bg
      : undefined;
    void syncWindowAppearance(studioTheme.mode, bgHex, titleBarBgHex);
    try {
      window.localStorage.setItem(STUDIO_THEME_ID_KEY, studioThemeId);
      window.localStorage.setItem(STUDIO_LAST_DARK_THEME_KEY, lastDarkThemeId);
      window.localStorage.setItem(STUDIO_LAST_LIGHT_THEME_KEY, lastLightThemeId);
      window.localStorage.setItem("gamestudio_theme", studioTheme.mode);
      window.localStorage.setItem("gamestudio_palette", studioThemeId);
      window.localStorage.setItem(
        STUDIO_THEME_VERSION_KEY,
        STUDIO_THEME_VERSION,
      );
    } catch {
      // ignore storage errors
    }
  }, [studioThemeId, studioTheme, lastDarkThemeId, lastLightThemeId, authStatus]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      applyStudioTypographyAttributes(document.documentElement, typography);
    }
    try {
      persistStudioTypography(window.localStorage, typography);
    } catch {
      // ignore storage errors
    }
  }, [typography]);

  const setStudioTheme = useCallback(
    (next: StudioThemeId) => {
      const resolvedId = resolveStudioThemeId(next, theme);
      const nextPreset = getStudioTheme(resolvedId);
      setStudioThemeIdState(resolvedId);
      if (nextPreset.mode === "dark") {
        setLastDarkThemeId(resolvedId);
      } else {
        setLastLightThemeId(resolvedId);
      }
    },
    [theme],
  );

  const toggleTheme = useCallback(() => {
    if (theme === "light") {
      setStudioThemeIdState(lastDarkThemeId);
    } else {
      setStudioThemeIdState(lastLightThemeId);
    }
  }, [theme, lastDarkThemeId, lastLightThemeId]);

  const setPalette = useCallback(
    (next: StudioThemeId) => {
      setStudioTheme(next);
    },
    [setStudioTheme],
  );

  const resetStudioTheme = useCallback(() => {
    setStudioThemeIdState(DEFAULT_STUDIO_THEME_ID);
    setLastDarkThemeId(DEFAULT_DARK_THEME_ID);
    setLastLightThemeId(DEFAULT_LIGHT_THEME_ID);
  }, []);

  const resetPalette = resetStudioTheme;

  const setTypography = useCallback((patch: Partial<StudioTypographySettings>) => {
    setTypographyState((prev) => normalizeStudioTypography({ ...prev, ...patch }));
  }, []);

  const resetTypography = useCallback(() => {
    setTypographyState({ ...DEFAULT_STUDIO_TYPOGRAPHY });
  }, []);

  const setNotificationsEnabled = useCallback((value: boolean) => {
    writeNotificationsEnabled(value);
  }, []);

  const setSendShortcut = useCallback((mode: SendShortcutMode) => {
    setSendShortcutState(mode);
    try {
      window.localStorage.setItem("gamestudio_send_shortcut", mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setRightPanelWidth = useCallback((width: number) => {
    const isWin = isWindowsElectronRuntime();
    const clamped = clampCol4Width(width, isWin);
    setSpatialLayoutBase((prev) => {
      const next = setCol4WidthPref(prev, clamped, isWin);
      writePersistedSpatialLayoutV5(next);
      return next;
    });
    try {
      window.localStorage.setItem(
        RIGHT_PANEL_WIDTH_STORAGE_KEY,
        String(clamped),
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetRightPanelWidth = useCallback(() => {
    setRightPanelWidth(DEFAULT_RIGHT_PANEL_WIDTH);
  }, [setRightPanelWidth]);

  const setLeftSidebarWidth = useCallback((width: number) => {
    const clamped = clampCol2Width(width);
    setSpatialLayoutBase((prev) => {
      const next = setCol2WidthPref(prev, clamped);
      writePersistedSpatialLayoutV5(next);
      return next;
    });
    try {
      window.localStorage.setItem(
        LEFT_SIDEBAR_WIDTH_STORAGE_KEY,
        String(clamped),
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetLeftSidebarWidth = useCallback(() => {
    setLeftSidebarWidth(DEFAULT_LEFT_SIDEBAR_WIDTH);
  }, [setLeftSidebarWidth]);

  const setCol1DefaultMode = useCallback((mode: Col1Mode) => {
    const normalized: Col1Mode = mode === "expanded" ? "expanded" : "rail";
    setCol1DefaultModeState(normalized);
    writeCol1DefaultMode(normalized);
    setSpatialLayoutBase((prev) =>
      setCol1UserExpanded(prev, normalized === "expanded"),
    );
  }, []);

  const setCol1Expanded = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        const resolvedNext =
          typeof next === "function" ? next(prev.col1UserPrefExpanded) : next;
        return setCol1UserExpanded(prev, resolvedNext);
      });
    },
    [],
  );

  const toggleCol1Mode = useCallback(() => {
    setSpatialLayoutBase((prev) => toggleCol1UserExpanded(prev));
  }, []);

  const setCol2Open = useCallback(
    (_next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        if (prev.col2Open && prev.col2UserPrefOpen) return prev;
        return setCol2UserOpen(prev, true);
      });
    },
    [],
  );

  const toggleCol2Open = useCallback(() => {
    setSpatialLayoutBase((prev) => {
      if (prev.col2Open && prev.col2UserPrefOpen) return prev;
      return toggleCol2UserOpen(prev);
    });
  }, []);

  const setLeftSidebarCollapsed = useCallback(
    (_next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        if (prev.col2Open && prev.col2UserPrefOpen) return prev;
        return setCol2UserOpen(prev, true);
      });
    },
    [],
  );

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
    [],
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
  const [selectedExecutionPlanId, setSelectedExecutionPlanId] = useState<
    string | null
  >(null);
  const selectedExecutionPlanIdRef = useRef<string | null>(null);
  selectedExecutionPlanIdRef.current = selectedExecutionPlanId;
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
    [setCapabilitiesMobilePane, setKnowledgeMobilePane, setReportsMobilePane],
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
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [studioSettings, setStudioSettings] = useState<StudioSettings | null>(
    null,
  );
  const [onboardingState, setOnboardingState] = useState<OnboardingState | null>(
    null,
  );
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [studioPlugins, setStudioPlugins] = useState<StudioPluginRecord[]>(() =>
    createDefaultBuiltinPluginRecords(),
  );
  const [studioPluginsLoaded, setStudioPluginsLoaded] = useState(false);
  const legacyMarkdownPluginsMigratedRef = useRef(false);
  const studioSettingsJsonRef = useRef<string | null>(null);
  const applyStudioSettingsIfChanged = useCallback((next: StudioSettings) => {
    const serialized = JSON.stringify(next);
    if (studioSettingsJsonRef.current === serialized) {
      return;
    }
    studioSettingsJsonRef.current = serialized;
    setStudioSettings(next);
  }, []);
  const [subscriptionUsage, setSubscriptionUsage] =
    useState<SubscriptionUsageSummary | null>(null);
  const [subscriptionUsageLoading, setSubscriptionUsageLoading] =
    useState(false);
  const [subscriptionUsageError, setSubscriptionUsageError] = useState<
    string | null
  >(null);
  const [dispatchOverview, setDispatchOverview] = useState<DispatchOverview>({
    projects: [],
    pendingDecisions: [],
  });
  const [dispatchVersionByProject, setDispatchVersionByProject] = useState<
    Record<string, number>
  >({});
  const [globalBoardVersion, setGlobalBoardVersion] = useState(0);
  const [globalDispatchVersion, setGlobalDispatchVersion] = useState(0);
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
  const [rightDock, dispatchRightDock] = useReducer(
    rightDockReducer,
    INITIAL_RIGHT_DOCK_STATE,
  );
  const rightDockRef = useRef(rightDock);
  rightDockRef.current = rightDock;
  const rightDockSeqRef = useRef(0);
  const nextRightDockTabId = useCallback(() => {
    rightDockSeqRef.current += 1;
    return `rd-tab-${rightDockSeqRef.current}`;
  }, []);

  const activeRightDockTab = useMemo(
    () =>
      rightDock.activeTabId
        ? (rightDock.tabs.find((t) => t.id === rightDock.activeTabId) ?? null)
        : null,
    [rightDock.activeTabId, rightDock.tabs],
  );

  const openRightDockPane = useCallback(
    <TPayload = Record<string, unknown>>(
      input: OpenRightDockPaneInput<TPayload>,
    ): string => {
      const genericInput = input as OpenRightDockPaneInput<Record<string, unknown>>;
      const resolvedKey = resolveSingletonKeyForOpen(
        genericInput,
        defaultRightDockPaneRegistry,
      );
      const resolvedScope = resolveRightDockPaneScope(
        genericInput.kind,
        genericInput.scope ?? defaultRightDockPaneRegistry.get(genericInput.kind)?.scope,
      );
      if (resolvedKey !== null) {
        const existing = rightDockRef.current.tabs.find(
          (t) => t.kind === genericInput.kind && t.singletonKey === resolvedKey,
        );
        if (existing) {
          dispatchRightDock({
            type: "open_pane",
            id: existing.id,
            input: genericInput,
            resolvedSingletonKey: resolvedKey,
            resolvedScope,
          });
          return existing.id;
        }
      }
      const id = nextRightDockTabId();
      dispatchRightDock({
        type: "open_pane",
        id,
        input: genericInput,
        resolvedSingletonKey: resolvedKey,
        resolvedScope,
      });
      return id;
    },
    [nextRightDockTabId],
  );

  const activateRightDockTab = useCallback((tabId: string) => {
    dispatchRightDock({ type: "activate_tab", tabId });
  }, []);

  const closeRightDockTab = useCallback((tabId: string) => {
    dispatchRightDock({ type: "close_tab", tabId });
  }, []);

  const closeAllRightDockTabs = useCallback(() => {
    dispatchRightDock({ type: "close_all_tabs" });
  }, []);

  const openRightDock = useCallback(() => {
    dispatchRightDock({ type: "set_open", open: true });
  }, []);

  const closeRightDock = useCallback(() => {
    dispatchRightDock({ type: "set_open", open: false });
  }, []);

  const toggleRightDock = useCallback(
    (
      fallbackPane?: OpenRightDockPaneInput,
      options?: { forceFallback?: boolean },
    ) => {
      const genericFallback = fallbackPane as
        | OpenRightDockPaneInput<Record<string, unknown>>
        | undefined;
      dispatchRightDock({
        type: "toggle_open",
        fallbackId: genericFallback ? nextRightDockTabId() : undefined,
        fallbackPane: genericFallback,
        fallbackSingletonKey: genericFallback
          ? resolveSingletonKeyForOpen(genericFallback, defaultRightDockPaneRegistry)
          : null,
        forceFallback: options?.forceFallback,
      });
    },
    [nextRightDockTabId],
  );

  const setRightDockWide = useCallback((wide: boolean) => {
    dispatchRightDock({ type: "set_wide", wide });
  }, []);

  const toggleRightDockWide = useCallback(() => {
    dispatchRightDock({ type: "toggle_wide" });
  }, []);

  const popRightDockEscape = useCallback(():
    | "pop_child_tab"
    | "collapse_dock"
    | "none" => {
    const cur = rightDockRef.current;
    if (!cur.open) return "none";
    const active = cur.activeTabId
      ? cur.tabs.find((t) => t.id === cur.activeTabId)
      : undefined;
    const outcome = active?.parentTabId ? "pop_child_tab" : "collapse_dock";
    dispatchRightDock({ type: "pop_escape" });
    return outcome;
  }, []);

  const reconcileRightDockProjectScope = useCallback(
    (projectId: string | null, projectName?: string | null) => {
      dispatchRightDock({
        type: "reconcile_project_scope",
        projectId,
        projectName,
      });
    },
    [],
  );

  const updateRightDockTab = useCallback(
    (
      tabId: string,
      patch: { title?: string; payloadPatch?: Record<string, unknown> },
    ) => {
      dispatchRightDock({
        type: "update_tab",
        tabId,
        title: patch.title,
        payloadPatch: patch.payloadPatch,
      });
    },
    [],
  );

  // Derived compatibility aliases mapped from the unified multi-tab right dock
  const executionDrawerOpen = rightDock.open;
  const executionDrawerTab: ExecutionDrawerTab = useMemo(() => {
    if (!activeRightDockTab) return "workers";
    if (activeRightDockTab.kind === "trace") return "trace";
    if (
      activeRightDockTab.kind === "worker_session" ||
      activeRightDockTab.kind === "global_queue" ||
      activeRightDockTab.kind === "project_overview"
    ) {
      return "workers";
    }
    return "report";
  }, [activeRightDockTab]);
  const selectedExecutionJobId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    if (typeof p.taskId === "string" && p.taskId.trim()) return p.taskId;
    if (typeof p.jobId === "string" && p.jobId.trim()) return p.jobId;
    return null;
  }, [activeRightDockTab]);
  const selectedExecutionCapsuleId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.capsuleMessageId === "string" ? p.capsuleMessageId : null;
  }, [activeRightDockTab]);
  const selectedExecutionProjectId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.projectId === "string" ? p.projectId : null;
  }, [activeRightDockTab]);
  const executionDrawerScope: ExecutionDrawerScope =
    activeRightDockTab?.kind === "global_queue" ? "global_queue" : "project";
  const selectedExecutionDiffFilePath: string | null = useMemo(() => {
    if (!activeRightDockTab || activeRightDockTab.kind !== "file_diff") {
      return null;
    }
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.filePath === "string" && p.filePath.trim()
      ? p.filePath
      : null;
  }, [activeRightDockTab]);
  const activePluginDock = useMemo(() => {
    if (!rightDock.open || !activeRightDockTab) return null;
    const pluginId = resolvePluginIdForRightDockTab(
      defaultStudioToolPluginRegistry,
      activeRightDockTab,
    );
    if (!pluginId) return null;
    if (activeRightDockTab.kind === "plugin") {
      const p = activeRightDockTab.payload as Record<string, unknown>;
      return {
        pluginId,
        expanded: rightDock.wide,
        payload:
          p.pluginPayload && typeof p.pluginPayload === "object"
            ? (p.pluginPayload as Record<string, unknown>)
            : null,
      };
    }
    return {
      pluginId,
      expanded: rightDock.wide,
      payload: activeRightDockTab.payload as Record<string, unknown>,
    };
  }, [activeRightDockTab, rightDock.open, rightDock.wide]);

  // 插件被禁用或卸载时，立即关闭其关联的右侧停靠标签页并清理徽标
  useEffect(() => {
    if (studioPlugins.length === 0) return;
    for (const rec of studioPlugins) {
      if (!rec.installed || !rec.enabled) {
        setPluginUtilityBadge(rec.manifest.id, null);
      }
    }
    if (rightDock.tabs.length === 0) return;
    for (const tab of rightDock.tabs) {
      const pluginId = resolvePluginIdForRightDockTab(
        defaultStudioToolPluginRegistry,
        tab,
      );
      if (!pluginId) continue;
      const rec = studioPlugins.find((p) => p.manifest.id === pluginId);
      if (rec && (!rec.installed || !rec.enabled)) {
        dispatchRightDock({ type: "close_tab", tabId: tab.id });
      }
    }
  }, [rightDock.tabs, studioPlugins]);

  const [activeCapabilityRun, setActiveCapabilityRunState] =
    useState<CapabilityRunResult | null>(null);
  const activeCapabilityRunRef = useRef<CapabilityRunResult | null>(null);
  activeCapabilityRunRef.current = activeCapabilityRun;
  const setActiveCapabilityRun = useCallback(
    (run: CapabilityRunResult | null) => {
      activeCapabilityRunRef.current = run;
      setActiveCapabilityRunState(run);
    },
    [],
  );
  const [knowledgeCountByProject, setKnowledgeCountByProject] = useState<
    Record<string, number>
  >({});
  const [liveWorkerActivityByTicketId, setLiveWorkerActivityByTicketId] =
    useState<Record<string, LiveWorkerActivitySnapshot>>({});

  const [projectViewMode, setProjectViewModeState] = useState<ProjectViewMode>(
    () => {
      try {
        const saved = window.localStorage.getItem("gamestudio_project_view");
        if (saved) {
          return normalizeLegacyProjectViewMode(saved);
        }
        return "overview";
      } catch {
        return "overview";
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
  const executionDrawerRef = useRef({
    open: executionDrawerOpen,
    tab: executionDrawerTab,
    selectedJobId: selectedExecutionJobId,
    selectedCapsuleId: selectedExecutionCapsuleId,
    selectedProjectId: selectedExecutionProjectId,
    scope: executionDrawerScope,
    selectedDiffFilePath: selectedExecutionDiffFilePath,
  });
  executionDrawerRef.current = {
    open: executionDrawerOpen,
    tab: executionDrawerTab,
    selectedJobId: selectedExecutionJobId,
    selectedCapsuleId: selectedExecutionCapsuleId,
    selectedProjectId: selectedExecutionProjectId,
    scope: executionDrawerScope,
    selectedDiffFilePath: selectedExecutionDiffFilePath,
  };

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
          ? projectsRef.current.find((p) => p.id === curProjId) ??
            projectsRef.current[0] ??
            null
          : projectsRef.current[0] ?? null;
      const resolvedProjId =
        curTab === "chat" ? (curProject?.id ?? curProjId) : curProjId;
      // RightDock multi-tab stack is decoupled from center navigation history (C5/C6)
      const drawerSnapshot: NavigationDrawerSnapshot | null = null;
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
        drawerSnapshot,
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
    [],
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
        window.localStorage.setItem(
          "gamestudio_project_view",
          normalizedView,
        );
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
      // Note: RightDock multi-tab stack is decoupled from center history snapshots (C5/C6).
      // Cross-project navigation reconciles project-scoped tabs via applySelectedProjectIdOnly().
    },
    [
      applySelectedProjectIdOnly,
      setActiveTabState,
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
    [buildCurrentNavigationSnapshot],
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
    [clearWorkerSessionFocus, recordNavigationBeforeJump, setActiveTabState],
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
      recordNavigationBeforeJump,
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
      if (options?.workItemId && resolvedPid) {
        setWorkCol2SelectedItemId(resolvedPid, options.workItemId);
        setWorkDetailSubTab(resolvedPid, options.workItemId, "report");
        emitWorkRouteTarget({
          projectId: resolvedPid,
          workItemId: options.workItemId,
          subTab: "report",
          standaloneReportId: null,
          standaloneWorkView: null,
          creativePlanId: null,
        });
        return;
      }
      if (resolvedPid) {
        setWorkCol2SelectedItemId(resolvedPid, null);
        emitWorkRouteTarget({
          projectId: resolvedPid,
          workItemId: null,
          subTab: null,
          standaloneReportId: taskId,
          standaloneWorkView: null,
          creativePlanId: null,
        });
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
              }
            })
            .catch(() => undefined);
        }
      }
    },
    [
      applySelectedProjectIdOnly,
      clearWorkerSessionFocus,
      emitWorkRouteTarget,
      openRightDockPane,
      recordNavigationBeforeJump,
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
      recordNavigationBeforeJump,
      setActiveTabState,
      setProjectViewMode,
      setReportsMobilePane,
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
        const nextTaskId = itemId !== undefined ? itemId : selectedTaskReportIdRef.current;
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
            projectViewMode: nextTab === "chat" ? "skills" : projectViewModeRef.current,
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

  const setProjectKnowledgeCount = useCallback(
    (projectId: string, count: number) => {
      setKnowledgeCountByProject((prev) => {
        if (prev[projectId] === count) {
          return prev;
        }
        return { ...prev, [projectId]: count };
      });
    },
    [],
  );

  const [projects, setProjects] = useState<Project[]>([]);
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
  const [inbox, setInbox] = useState<{
    blockers: BlockerInboxItem[];
    gates: GateInboxItem[];
  }>({ blockers: [], gates: [] });
  const [dagByProject, setDagByProject] = useState<
    Record<string, ProjectDagState>
  >({});
  const [chats, setChats] = useState<GlobalChatItem[]>([]);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [locks, setLocks] = useState<LockSnapshot>({ locks: [], waitQueue: [] });
  const [runnerTokens, setRunnerTokens] = useState<RunnerTokenInfo[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [reportedSubviewSignals, setReportedSubviewSignals] =
    useState<ProjectSubviewSignalsMap>({});
  const [sidebarSeenState, setSidebarSeenState] = useState<SidebarSeenState>({});
  const [sidebarSeenLoadedUserId, setSidebarSeenLoadedUserId] = useState<
    string | null
  >(null);
  const [completionSeenState, setCompletionSeenState] =
    useState<CompletionSeenState>(() => createEmptyCompletionSeenState());
  const [completionSeenLoadedUserId, setCompletionSeenLoadedUserId] = useState<
    string | null
  >(null);
  const [roles, setRoles] = useState<RoleProfile[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  useEffect(() => {
    if (!user) return;
    setUsers((prev) =>
      prev.some((u) => u.id === user.id && u !== user)
        ? prev.map((u) => (u.id === user.id ? user : u))
        : prev,
    );
  }, [user]);
  const [workflowTemplates, setWorkflowTemplates] = useState<WorkflowTemplate[]>(
    [],
  );
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [discussions, setDiscussions] = useState<Discussion[]>([]);
  const [discussionDeltasById, setDiscussionDeltasById] = useState<
    Record<string, DiscussionDeltaEntry[]>
  >({});
  const [discussionVersionById, setDiscussionVersionById] = useState<
    Record<string, number>
  >({});
  const [selectedDiscussionId, setSelectedDiscussionId] = useState<
    string | null
  >(null);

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

  const [transcriptDeltasByRun, setTranscriptDeltasByRun] = useState<
    Record<string, TranscriptDeltaEntry[]>
  >({});

  const [selectedChatTaskId, setSelectedChatTaskId] = useState<string | null>(
    null,
  );
  const activeInspectorTaskId: string | null = useMemo(() => {
    if (!rightDock.open || activeRightDockTab?.kind !== "dag_task") {
      return null;
    }
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.taskId === "string" && p.taskId.trim() ? p.taskId : null;
  }, [activeRightDockTab, rightDock.open]);

  const setActiveInspectorTaskId = useCallback(
    (taskId: string | null) => {
      if (taskId && taskId.trim()) {
        const cleanId = taskId.trim();
        openRightDockPane({
          kind: "dag_task",
          singletonKey: `dag:${cleanId}`,
          payload: { taskId: cleanId },
        });
        return;
      }
      const cur = rightDockRef.current;
      const active = cur.tabs.find((t) => t.id === cur.activeTabId);
      if (active?.kind === "dag_task") {
        dispatchRightDock({ type: "close_tab", tabId: active.id });
      }
    },
    [openRightDockPane],
  );

  const resolvedSpatialLayout = useMemo(
    () =>
      resolveSpatialLayoutV5({
        viewportWidth,
        state: { ...spatialLayoutBase, col4Open: rightDock.open },
        isWinFrameless: isWindowsElectronRuntime(),
      }),
    [viewportWidth, spatialLayoutBase, rightDock.open],
  );
  const spatialLayout = useMemo<SpatialLayoutStateV5>(
    () => ({
      col1Mode: resolvedSpatialLayout.col1EffectiveMode,
      col1UserPrefExpanded: spatialLayoutBase.col1UserPrefExpanded,
      col2Open: resolvedSpatialLayout.col2EffectiveOpen,
      col2UserPrefOpen: spatialLayoutBase.col2UserPrefOpen,
      col2DesiredWidth: spatialLayoutBase.col2DesiredWidth,
      col4Open: rightDock.open,
      col4DesiredWidth: spatialLayoutBase.col4DesiredWidth,
    }),
    [resolvedSpatialLayout, spatialLayoutBase, rightDock.open],
  );
  const col1Mode = resolvedSpatialLayout.col1EffectiveMode;
  const col2Open = resolvedSpatialLayout.col2EffectiveOpen;
  const leftSidebarCollapsed = !col2Open;
  const effectiveCol1Width = resolvedSpatialLayout.col1Width;
  const effectiveCol2Width = col2Open
    ? resolvedSpatialLayout.col2Width
    : spatialLayoutBase.col2DesiredWidth;
  const effectiveLeftSidebarWidth = effectiveCol2Width;
  const effectiveRightPanelWidth = rightDock.open
    ? resolvedSpatialLayout.col4Width
    : spatialLayoutBase.col4DesiredWidth;
  const col2MaxAllowed = resolvedSpatialLayout.col2MaxAllowed;
  const rightPanelMaxAllowed = resolvedSpatialLayout.col4MaxAllowed;
  const effectivePanelLayout = useMemo(
    () => ({
      leftWidth: effectiveCol2Width,
      rightWidth: effectiveRightPanelWidth,
      leftMaxAllowed: col2MaxAllowed,
      rightMaxAllowed: rightPanelMaxAllowed,
      mainWidth: resolvedSpatialLayout.col3Width,
    }),
    [
      effectiveCol2Width,
      effectiveRightPanelWidth,
      col2MaxAllowed,
      rightPanelMaxAllowed,
      resolvedSpatialLayout.col3Width,
    ],
  );
  const [taskDetailsVersion, setTaskDetailsVersion] = useState(0);
  const [taskVersionById, setTaskVersionById] = useState<Record<string, number>>(
    {},
  );
  const [settledRunIds, setSettledRunIds] = useState<Record<string, boolean>>(
    {},
  );
  const [loadingData, setLoadingData] = useState(false);
  const [syncStatus, setSyncStatusState] = useState<SyncStatus>("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const wsClientRef = useRef<StudioWsClient | null>(null);
  const dagCacheKeysRef = useRef<Set<string>>(new Set());
  const prevWsStatusRef = useRef<WsConnectionStatus>("disconnected");
  const hasConnectedOnceRef = useRef(false);
  const projectsRef = useRef<Project[]>(projects);
  const dispatchOverviewRef = useRef<DispatchOverview>(dispatchOverview);
  const producerMemberIdRef = useRef<string | null>(producerMemberId);
  const selectedDiscussionIdRef = useRef<string | null>(selectedDiscussionId);
  const selectedChatTaskIdRef = useRef<string | null>(null);
  const activeInspectorTaskIdRef = useRef<string | null>(null);
  const userRef = useRef<User | null>(null);
  const authStatusRef = useRef<AuthStatus>(authStatus);
  const wsStatusRef = useRef<WsConnectionStatus>(wsStatus);
  const syncStatusRef = useRef<SyncStatus>(syncStatus);
  const handleWsEventRef = useRef<(ev: ServerToWebEvent) => void>(() => {});
  const markOutcomeKeySeenRef = useRef<(key: string) => void>(() => {});
  const chatsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatsInFlightRef = useRef<Promise<void> | null>(null);
  const subscriptionUsageInFlightRef = useRef<Promise<void> | null>(null);
  const chatsDirtyRef = useRef(false);
  const inboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dispatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevDecisionCountRef = useRef<number | null>(null);
  const dagTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const liveWorkerActivityByTicketRef = useRef<
    Record<string, LiveWorkerActivitySnapshot>
  >({});
  const workerActivityTrailingTimersRef = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});
  const pendingWorkerActivityByTicketRef = useRef<
    Record<string, LiveWorkerActivitySnapshot>
  >({});
  const refreshAllInFlightRef = useRef<Promise<void> | null>(null);
  const refreshAllDirtyRef = useRef(false);
  const refreshAllOverrideUserRef = useRef<User | null | undefined>(undefined);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryAttemptRef = useRef(0);
  const recoverInFlightRef = useRef<Promise<void> | null>(null);

  projectsRef.current = projects;
  dispatchOverviewRef.current = dispatchOverview;
  producerMemberIdRef.current = producerMemberId;
  selectedDiscussionIdRef.current = selectedDiscussionId;
  selectedChatTaskIdRef.current = selectedChatTaskId;
  activeInspectorTaskIdRef.current = activeInspectorTaskId;
  userRef.current = user;
  authStatusRef.current = authStatus;
  wsStatusRef.current = wsStatus;
  syncStatusRef.current = syncStatus;

  const setAuthStatus = useCallback((next: AuthStatus) => {
    authStatusRef.current = next;
    setAuthStatusState(next);
  }, []);

  const setSyncStatus = useCallback((next: SyncStatus) => {
    syncStatusRef.current = next;
    setSyncStatusState(next);
  }, []);

  const can = useCallback(
    (permission: UserPermission, projectId?: string) =>
      checkUserPermission(user, permission, projectId),
    [user],
  );

  const clearScheduledRefreshes = useCallback(() => {
    if (chatsTimerRef.current) {
      clearTimeout(chatsTimerRef.current);
      chatsTimerRef.current = null;
    }
    chatsDirtyRef.current = false;
    if (inboxTimerRef.current) {
      clearTimeout(inboxTimerRef.current);
      inboxTimerRef.current = null;
    }
    if (dispatchTimerRef.current) {
      clearTimeout(dispatchTimerRef.current);
      dispatchTimerRef.current = null;
    }
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    autoRetryAttemptRef.current = 0;
    for (const timer of Object.values(dagTimersRef.current)) {
      clearTimeout(timer);
    }
    dagTimersRef.current = {};
    for (const timer of Object.values(workerActivityTrailingTimersRef.current)) {
      clearTimeout(timer);
    }
    workerActivityTrailingTimersRef.current = {};
    pendingWorkerActivityByTicketRef.current = {};
  }, []);

  const bumpTaskVersion = useCallback((taskId: string) => {
    setTaskDetailsVersion((v) => v + 1);
    setTaskVersionById((prev) => ({
      ...prev,
      [taskId]: (prev[taskId] ?? 0) + 1,
    }));
  }, []);

  const bumpDiscussionVersion = useCallback((discussionId: string) => {
    setDiscussionVersionById((prev) => ({
      ...prev,
      [discussionId]: (prev[discussionId] ?? 0) + 1,
    }));
  }, []);

  const bumpDispatchVersion = useCallback((projectId: string) => {
    setDispatchVersionByProject((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] ?? 0) + 1,
    }));
  }, []);

  const bumpGlobalDispatchVersion = useCallback(() => {
    setGlobalDispatchVersion((v) => v + 1);
    setGlobalBoardVersion((v) => v + 1);
  }, []);

  const refreshStudioPlugins = useCallback(async () => {
    try {
      const res = await api.listStudioPlugins();
      if (Array.isArray(res?.plugins)) {
        setStudioPlugins(res.plugins);
        setStudioPluginsLoaded(true);
      }
    } catch {
      // 保留当前已加载插件状态
    }
  }, []);

  const setStudioPluginsSnapshot = useCallback(
    (plugins: StudioPluginRecord[]) => {
      setStudioPlugins(plugins);
      setStudioPluginsLoaded(true);
    },
    [],
  );

  // R7: 将服务端 studioPlugins 中的 markdown_renderer 启停态实时同步至内存注册表
  useEffect(() => {
    if (!studioPluginsLoaded) return;
    const states = extractMarkdownPluginEnabledStates(studioPlugins);
    defaultMarkdownPluginRegistry.syncExternalEnabledStates(states);
  }, [studioPlugins, studioPluginsLoaded]);

  // R7: 具备 governance_manage 权限且首次拉取完服务端插件后，一次性无损迁移旧 localStorage 覆盖项
  const canManageStudioPlugins = checkUserPermission(user, "governance_manage");
  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !canManageStudioPlugins ||
      !studioPluginsLoaded ||
      legacyMarkdownPluginsMigratedRef.current ||
      studioPlugins.length === 0
    ) {
      return;
    }
    legacyMarkdownPluginsMigratedRef.current = true;
    const patches = collectPendingLegacyMarkdownPluginMigrations(studioPlugins);
    if (patches.length === 0) {
      clearLegacyMarkdownPluginOverrides();
      return;
    }
    if (typeof api.updateStudioPlugin !== "function") {
      return;
    }
    void (async () => {
      try {
        await Promise.all(
          patches.map(({ pluginId, enabled }) =>
            api.updateStudioPlugin(pluginId, { enabled }),
          ),
        );
        clearLegacyMarkdownPluginOverrides();
        await refreshStudioPlugins();
      } catch {
        // 迁移失败时保留本地旧覆盖值，允许后续会话安全重试
        legacyMarkdownPluginsMigratedRef.current = false;
      }
    })();
  }, [
    authStatus,
    canManageStudioPlugins,
    studioPluginsLoaded,
    studioPlugins,
    refreshStudioPlugins,
  ]);

  const refreshSubscriptionUsage = useCallback((forceRefresh = false) => {
    if (!forceRefresh && subscriptionUsageInFlightRef.current) {
      return subscriptionUsageInFlightRef.current;
    }
    setSubscriptionUsageLoading(true);
    let run!: Promise<void>;
    run = (async () => {
      try {
        const res = await api.getSubscriptionUsage(forceRefresh);
        if (res?.usage) {
          const nextUsage = res.usage;
          setSubscriptionUsage((prev) => {
            try {
              if (prev && JSON.stringify(prev) === JSON.stringify(nextUsage)) {
                return prev;
              }
            } catch {}
            return nextUsage;
          });
          setSubscriptionUsageError((prev) => (prev === null ? prev : null));
        }
      } catch (err) {
        setSubscriptionUsageError(
          err instanceof Error ? err.message : "订阅额度拉取失败",
        );
      } finally {
        setSubscriptionUsageLoading(false);
        if (subscriptionUsageInFlightRef.current === run) {
          subscriptionUsageInFlightRef.current = null;
        }
      }
    })();
    if (!forceRefresh) {
      subscriptionUsageInFlightRef.current = run;
    }
    return run;
  }, []);

  const setSubscriptionUsageSnapshot = useCallback(
    (usage: SubscriptionUsageSummary) => {
      setSubscriptionUsage(usage);
      setSubscriptionUsageError(null);
    },
    [],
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
      recordNavigationBeforeJump,
      setActiveTabState,
      setSettingsSection,
    ],
  );

  const applyDispatchOverview = useCallback((raw: DispatchOverview) => {
    const normalizedOverview: DispatchOverview = {
      ...raw,
      projects: Array.isArray(raw.projects) ? raw.projects : [],
      pendingDecisions: Array.isArray(raw.pendingDecisions)
        ? raw.pendingDecisions
        : [],
    };
    const prevOverview = dispatchOverviewRef.current;
    try {
      if (JSON.stringify(prevOverview) === JSON.stringify(normalizedOverview)) {
        return;
      }
    } catch {
      // Fallback to applying update
    }
    dispatchOverviewRef.current = normalizedOverview;
    setDispatchOverview(normalizedOverview);
    if (userRef.current) {
      writeWorkspaceSnapshot({
        user: userRef.current,
        producerMemberId: producerMemberIdRef.current,
        projects: projectsRef.current,
        dispatchOverview: normalizedOverview,
        selectedProjectId: selectedProjectIdRef.current,
      });
    }
  }, []);

  const markDecisionResolved = useCallback(
    (
      projectId: string,
      messageId: string,
      updatedMessage?: DispatchMessage | null,
      updatedThread?: ProjectDispatchThread | null,
    ) => {
      patchCachedProjectDispatchDecision(
        projectId,
        messageId,
        updatedMessage,
        updatedThread,
      );
      const cur = dispatchOverviewRef.current;
      const nextPendingDecisions = cur.pendingDecisions.filter(
        (d) => d.messageId !== messageId,
      );
      const remainingForProject = nextPendingDecisions.filter(
        (d) => d.projectId === projectId,
      ).length;
      const nextProjects = cur.projects.map((p) => {
        if (p.projectId !== projectId) {
          return p;
        }
        const nextStatus =
          updatedThread?.status ??
          (p.status === "needs_you" && remainingForProject === 0
            ? p.activeWorkersCount > 0
              ? "working"
              : "idle"
            : p.status);
        return {
          ...p,
          pendingDecisionCount: remainingForProject,
          status: nextStatus,
        };
      });
      applyDispatchOverview({
        ...cur,
        projects: nextProjects,
        pendingDecisions: nextPendingDecisions,
      });
      if (projectId === "__studio_global__") {
        bumpGlobalDispatchVersion();
      } else {
        bumpDispatchVersion(projectId);
        setGlobalBoardVersion((v) => v + 1);
      }
    },
    [applyDispatchOverview, bumpDispatchVersion, bumpGlobalDispatchVersion],
  );

  const refreshRuntimeAndDispatch = useCallback(
    async (options?: { forceRefreshRuntime?: boolean }) => {
      // Never block fast runtime/settings/overview updates on slow external CLI quota probes.
      void refreshSubscriptionUsage(false);
      const [runtimeRes, settingsRes, overviewRes] =
        await Promise.allSettled([
          api.getRuntimeStatus(Boolean(options?.forceRefreshRuntime)),
          api.getStudioSettings(),
          api.getDispatchOverview(),
        ]);
    if (runtimeRes.status === "fulfilled" && runtimeRes.value?.status) {
      const nextRuntime = runtimeRes.value.status;
      setRuntimeStatus((prev) => {
        try {
          if (prev && JSON.stringify(prev) === JSON.stringify(nextRuntime)) {
            return prev;
          }
        } catch {}
        return nextRuntime;
      });
    }
    if (settingsRes.status === "fulfilled" && settingsRes.value?.settings) {
      applyStudioSettingsIfChanged(settingsRes.value.settings);
    }
    if (
      overviewRes.status === "fulfilled" &&
      overviewRes.value &&
      typeof overviewRes.value === "object" &&
      (Array.isArray(overviewRes.value.projects) ||
        Array.isArray(overviewRes.value.pendingDecisions))
    ) {
      applyDispatchOverview(overviewRes.value);
    }
  }, [applyDispatchOverview, applyStudioSettingsIfChanged, refreshSubscriptionUsage]);

  const scheduleRefreshDispatch = useCallback(() => {
    if (dispatchTimerRef.current) {
      return;
    }
    dispatchTimerRef.current = setTimeout(() => {
      dispatchTimerRef.current = null;
      void api
        .getDispatchOverview()
        .then((res) => {
          if (
            res &&
            typeof res === "object" &&
            (Array.isArray(res.projects) || Array.isArray(res.pendingDecisions))
          ) {
            applyDispatchOverview(res);
            const curIds = new Set(projectsRef.current.map((p) => p.id));
            const overviewProjects = Array.isArray(res.projects)
              ? res.projects
              : [];
            const projectsDiffer =
              overviewProjects.length !== projectsRef.current.length ||
              overviewProjects.some((p) => !curIds.has(p.projectId));
            if (projectsDiffer) {
              void api
                .listProjects()
                .then((projRes) => {
                  if (Array.isArray(projRes?.projects)) {
                    projectsRef.current = projRes.projects;
                    setProjects(projRes.projects);
                  }
                })
                .catch(() => undefined);
            }
          }
        })
        .catch(() => undefined);
    }, 150);
  }, [applyDispatchOverview]);

  const refreshInbox = useCallback(async () => {
    if (inboxTimerRef.current) {
      clearTimeout(inboxTimerRef.current);
      inboxTimerRef.current = null;
    }
    const data = await api.getInbox();
    setInbox(data);
  }, []);

  const refreshProjectDag = useCallback(async (projectId: string) => {
    if (!projectId || projectId === "all") {
      return;
    }
    const pendingTimer = dagTimersRef.current[projectId];
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      delete dagTimersRef.current[projectId];
    }
    const data = await api.getProjectDag(projectId);
    dagCacheKeysRef.current.add(projectId);
    if (data && Array.isArray(data.tasks)) {
      setDagByProject((prev) => ({
        ...prev,
        [projectId]: data,
      }));
    }
  }, []);

  const refreshChats = useCallback(async () => {
    if (chatsTimerRef.current) {
      clearTimeout(chatsTimerRef.current);
      chatsTimerRef.current = null;
    }
    if (chatsInFlightRef.current) {
      chatsDirtyRef.current = true;
      return chatsInFlightRef.current;
    }
    const run = (async () => {
      do {
        chatsDirtyRef.current = false;
        const data = await api.listGlobalChats();
        setChats(data.chats);
      } while (chatsDirtyRef.current);
    })();
    chatsInFlightRef.current = run;
    try {
      await run;
    } finally {
      if (chatsInFlightRef.current === run) {
        chatsInFlightRef.current = null;
      }
    }
  }, []);

  const refreshWorkflows = useCallback(async () => {
    const [tplRes, runsRes] = await Promise.allSettled([
      api.listWorkflowTemplates(),
      api.listWorkflowRuns(),
    ]);
    if (tplRes.status === "fulfilled" && Array.isArray(tplRes.value?.templates)) {
      setWorkflowTemplates(tplRes.value.templates);
    }
    if (runsRes.status === "fulfilled" && Array.isArray(runsRes.value?.runs)) {
      setWorkflowRuns(runsRes.value.runs);
    }
  }, []);

  const refreshDiscussions = useCallback(async () => {
    try {
      const res = await api.listDiscussions();
      if (Array.isArray(res?.discussions)) {
        setDiscussions(res.discussions);
      }
    } catch {
      // preserve last known discussions on transient error
    }
  }, []);

  const refreshUsers = useCallback(async () => {
    if (!checkUserPermission(userRef.current, "user_manage")) {
      setUsers([]);
      return;
    }
    try {
      const res = await api.listUsers();
      if (Array.isArray(res?.users)) {
        setUsers(res.users);
      }
    } catch {
      // preserve last known users on transient error
    }
  }, []);

  const scheduleRefreshChats = useCallback(() => {
    if (chatsInFlightRef.current) {
      chatsDirtyRef.current = true;
      return;
    }
    if (chatsTimerRef.current) {
      return;
    }
    chatsTimerRef.current = setTimeout(() => {
      chatsTimerRef.current = null;
      void refreshChats().catch(() => undefined);
    }, 150);
  }, [refreshChats]);

  const scheduleRefreshInbox = useCallback(() => {
    if (inboxTimerRef.current) {
      return;
    }
    inboxTimerRef.current = setTimeout(() => {
      inboxTimerRef.current = null;
      void refreshInbox().catch(() => undefined);
    }, 150);
  }, [refreshInbox]);

  const scheduleRefreshDag = useCallback(
    (projectId: string) => {
      if (!projectId || projectId === "all" || dagTimersRef.current[projectId]) {
        return;
      }
      dagTimersRef.current[projectId] = setTimeout(() => {
        delete dagTimersRef.current[projectId];
        void refreshProjectDag(projectId).catch(() => undefined);
      }, 150);
    },
    [refreshProjectDag],
  );

  const refreshNodesAndLocks = useCallback(async () => {
    const canGov = checkUserPermission(userRef.current, "governance_manage");
    const [runnersRes, locksRes, tokensRes] = await Promise.all([
      api.listRunners(),
      api.listLocks(),
      canGov
        ? api.listRunnerTokens().catch(() => ({ tokens: [] }))
        : Promise.resolve({ tokens: [] as RunnerTokenInfo[] }),
    ]);
    setRunners(runnersRes.runners);
    setLocks(locksRes);
    setRunnerTokens(tokensRes.tokens);
  }, []);

  const refreshCatalog = useCallback(async () => {
    const [skillsRes, rolesRes, membersRes] = await Promise.all([
      api.listSkills(),
      api.listRoles(),
      api.listMembers(),
    ]);
    setSkills(skillsRes.skills);
    setSkillsLoaded(true);
    setRoles(rolesRes.roles);
    setMembers(membersRes.members);
  }, []);

  const handleUnauthorizedSession = useCallback(
    (notice?: string) => {
      setAppSessionToken(null);
      clearWorkspaceSnapshots();
      clearScheduledRefreshes();
      hasConnectedOnceRef.current = false;
      startupResolvedRef.current = false;
      userNavigatedRef.current = false;
      legacyMarkdownPluginsMigratedRef.current = false;
      setStudioPluginsLoaded(false);
      wsClientRef.current?.disconnect();
      userRef.current = null;
      setUser(null);
      setProducerMemberId(null);
      setAuthStatus("unauthenticated");
      setSyncStatus("idle");
      setSyncError(null);
      if (notice) {
        setAuthNotice(notice);
      }
    },
    [clearScheduledRefreshes],
  );

  const bumpActiveProjectViews = useCallback(() => {
    const curProjectId = selectedProjectIdRef.current;
    const effectivePid =
      curProjectId !== "all"
        ? curProjectId
        : projectsRef.current[0]?.id ?? null;
    const targetProjectIds = new Set<string>();
    if (effectivePid) {
      targetProjectIds.add(effectivePid);
    }
    const inline = getAllProjectsInlineState();
    if (
      inline.commTarget.kind === "project_supervisor" ||
      inline.commTarget.kind === "project_member" ||
      inline.commTarget.kind === "project_group" ||
      inline.commTarget.kind === "project_worker"
    ) {
      if (inline.commTarget.projectId) {
        targetProjectIds.add(inline.commTarget.projectId);
      }
    }
    if (inline.taskTarget?.projectId) {
      targetProjectIds.add(inline.taskTarget.projectId);
    }
    if (inline.docTarget?.projectId) {
      targetProjectIds.add(inline.docTarget.projectId);
    }
    if (inline.previewProjectId) {
      targetProjectIds.add(inline.previewProjectId);
    }
    for (const pid of targetProjectIds) {
      bumpDispatchVersion(pid);
      bumpWorkItemsVersion(pid);
      bumpOrgMessagesVersion(pid);
      bumpOrgMembersVersion(pid);
    }
    const chatTid = selectedChatTaskIdRef.current;
    const inspTid = activeInspectorTaskIdRef.current;
    if (chatTid) {
      bumpTaskVersion(chatTid);
    }
    if (inspTid && inspTid !== chatTid) {
      bumpTaskVersion(inspTid);
    }
    const discId = selectedDiscussionIdRef.current;
    if (discId) {
      bumpDiscussionVersion(discId);
    }
  }, [
    bumpDispatchVersion,
    bumpDiscussionVersion,
    bumpOrgMembersVersion,
    bumpOrgMessagesVersion,
    bumpTaskVersion,
    bumpWorkItemsVersion,
  ]);

  const executeRefreshAllOnce = useCallback(
    async (overrideUser?: User | null) => {
      const activeUser =
        overrideUser !== undefined ? overrideUser : userRef.current;
      const canGov = checkUserPermission(activeUser, "governance_manage");
      const canUsers = checkUserPermission(activeUser, "user_manage");

      setLoadingData(true);
      setSyncStatus("syncing");
      // Kick off subscription usage probe concurrently without blocking workspace hydration.
      void refreshSubscriptionUsage(false);
      try {
        // Fast-path project list so cold-start deep links into project board/comm lock the right sidebar immediately.
        const projectsPromise = api.listProjects();
        void projectsPromise
          .then((res) => {
            if (Array.isArray(res?.projects) && projectsRef.current.length === 0) {
              projectsRef.current = res.projects;
              setProjects(res.projects);
            }
          })
          .catch(() => undefined);

        const [
          projectsRes,
          inboxRes,
          chatsRes,
          runnersRes,
          locksRes,
          tokensRes,
          skillsRes,
          rolesRes,
          membersRes,
          wfTemplatesRes,
          wfRunsRes,
          discussionsRes,
          usersRes,
          runtimeRes,
          settingsRes,
          overviewRes,
          pluginsRes,
        ] = await Promise.allSettled([
          projectsPromise,
          api.getInbox(),
          api.listGlobalChats(),
          api.listRunners(),
          api.listLocks(),
          canGov
            ? api.listRunnerTokens()
            : Promise.resolve({ tokens: [] as RunnerTokenInfo[] }),
          api.listSkills(),
          api.listRoles(),
          api.listMembers(),
          api.listWorkflowTemplates(),
          api.listWorkflowRuns(),
          api.listDiscussions(),
          canUsers
            ? api.listUsers()
            : Promise.resolve({ users: [] as User[] }),
          api.getRuntimeStatus(),
          api.getStudioSettings(),
          api.getDispatchOverview(),
          api.listStudioPlugins(),
        ]);

        // 检测鉴权失效（401）：先用 api.me() 复核避免偶发单接口误判
        const coreResults = [projectsRes, overviewRes, inboxRes, chatsRes];
        const sawUnauthorized = coreResults.some(
          (r) =>
            r.status === "rejected" &&
            r.reason instanceof ApiError &&
            r.reason.status === 401,
        );
        if (sawUnauthorized) {
          try {
            await api.me();
          } catch (meErr) {
            if (meErr instanceof ApiError && meErr.status === 401) {
              handleUnauthorizedSession(
                "当前会话已失效或设备授权已撤销，请重新登录或配对。",
              );
              return;
            }
          }
        }

        let nextProjects = projectsRef.current;
        let nextOverview = dispatchOverviewRef.current;
        let nextSelectedProjectId = selectedProjectIdRef.current;

        if (
          projectsRes.status === "fulfilled" &&
          Array.isArray(projectsRes.value?.projects)
        ) {
          nextProjects = projectsRes.value.projects;
          projectsRef.current = nextProjects;
          setProjects(nextProjects);
        }
        if (
          inboxRes.status === "fulfilled" &&
          inboxRes.value &&
          Array.isArray(inboxRes.value.blockers) &&
          Array.isArray(inboxRes.value.gates)
        ) {
          setInbox(inboxRes.value);
        }
        if (
          chatsRes.status === "fulfilled" &&
          Array.isArray(chatsRes.value?.chats)
        ) {
          setChats(chatsRes.value.chats);
        }
        if (
          runnersRes.status === "fulfilled" &&
          Array.isArray(runnersRes.value?.runners)
        ) {
          setRunners(runnersRes.value.runners);
        }
        if (
          locksRes.status === "fulfilled" &&
          locksRes.value &&
          Array.isArray(locksRes.value.locks)
        ) {
          setLocks(locksRes.value);
        }
        if (
          tokensRes.status === "fulfilled" &&
          Array.isArray(tokensRes.value?.tokens)
        ) {
          setRunnerTokens(tokensRes.value.tokens);
        }
        if (
          skillsRes.status === "fulfilled" &&
          Array.isArray(skillsRes.value?.skills)
        ) {
          setSkills(skillsRes.value.skills);
          setSkillsLoaded(true);
        }
        if (
          rolesRes.status === "fulfilled" &&
          Array.isArray(rolesRes.value?.roles)
        ) {
          setRoles(rolesRes.value.roles);
        }
        if (
          membersRes.status === "fulfilled" &&
          Array.isArray(membersRes.value?.members)
        ) {
          setMembers(membersRes.value.members);
        }
        if (
          wfTemplatesRes.status === "fulfilled" &&
          Array.isArray(wfTemplatesRes.value?.templates)
        ) {
          setWorkflowTemplates(wfTemplatesRes.value.templates);
        }
        if (
          wfRunsRes.status === "fulfilled" &&
          Array.isArray(wfRunsRes.value?.runs)
        ) {
          setWorkflowRuns(wfRunsRes.value.runs);
        }
        if (
          discussionsRes.status === "fulfilled" &&
          Array.isArray(discussionsRes.value?.discussions)
        ) {
          setDiscussions(discussionsRes.value.discussions);
        }
        if (
          usersRes.status === "fulfilled" &&
          Array.isArray(usersRes.value?.users)
        ) {
          setUsers(usersRes.value.users);
        }
        if (runtimeRes.status === "fulfilled" && runtimeRes.value?.status) {
          setRuntimeStatus(runtimeRes.value.status);
        }
        if (settingsRes.status === "fulfilled" && settingsRes.value?.settings) {
          applyStudioSettingsIfChanged(settingsRes.value.settings);
        }
        if (
          pluginsRes.status === "fulfilled" &&
          Array.isArray(pluginsRes.value?.plugins)
        ) {
          setStudioPlugins(pluginsRes.value.plugins);
          setStudioPluginsLoaded(true);
        }
        if (
          overviewRes.status === "fulfilled" &&
          overviewRes.value &&
          typeof overviewRes.value === "object" &&
          (Array.isArray(overviewRes.value.projects) ||
            Array.isArray(overviewRes.value.pendingDecisions))
        ) {
          nextOverview = {
            ...overviewRes.value,
            projects: Array.isArray(overviewRes.value.projects)
              ? overviewRes.value.projects
              : [],
            pendingDecisions: Array.isArray(overviewRes.value.pendingDecisions)
              ? overviewRes.value.pendingDecisions
              : [],
          };
          dispatchOverviewRef.current = nextOverview;
          setDispatchOverview(nextOverview);
        }

        if (projectsRes.status === "fulfilled" && !startupResolvedRef.current) {
          startupResolvedRef.current = true;
          if (!userNavigatedRef.current) {
            const deepLink = parseStartupDeepLink();
            const deepLinkProject = deepLink?.projectId
              ? nextProjects.find(
                  (p) =>
                    p.id === deepLink.projectId || p.slug === deepLink.projectId,
                )
              : undefined;
            if (deepLinkProject && deepLink) {
              nextSelectedProjectId = deepLinkProject.id;
              selectedProjectIdRef.current = deepLinkProject.id;
              setSelectedProjectIdState(deepLinkProject.id);
              writePersistedSelectedProjectId(deepLinkProject.id);
              setActiveTabState("chat");
              setProjectViewModeState("board");
              if (deepLink.itemId) {
                setWorkCol2SelectedItemId(deepLinkProject.id, deepLink.itemId);
                if (deepLink.tab) {
                  setWorkDetailSubTab(
                    deepLinkProject.id,
                    deepLink.itemId,
                    normalizeWorkDetailSubTabForLegacy(deepLink.tab),
                  );
                }
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: deepLink.itemId,
                  subTab: deepLink.tab ?? "overview",
                  standaloneReportId: null,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              } else if (deepLink.reportId) {
                setSelectedTaskReportId(deepLink.reportId);
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: null,
                  subTab: null,
                  standaloneReportId: deepLink.reportId,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              } else if (deepLink.planId) {
                setSelectedCreativePlanId(deepLink.planId);
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: null,
                  subTab: null,
                  standaloneReportId: null,
                  standaloneWorkView: "creative_plan",
                  creativePlanId: deepLink.planId,
                });
              }
            } else {
              const startupLoc = resolveStartupLocation({
                pref: readStartupPreference(),
                lastProjectId:
                  selectedProjectIdRef.current !== "all"
                    ? selectedProjectIdRef.current
                    : readPersistedSelectedProjectId(),
                projects: nextProjects,
                archivedProjectIds: readArchivedProjectIds(),
                savedTab:
                  typeof window !== "undefined"
                    ? window.localStorage.getItem("gamestudio_active_tab")
                    : null,
                savedProjectView:
                  typeof window !== "undefined"
                    ? window.localStorage.getItem("gamestudio_project_view")
                    : null,
                isMobile: isMobileLandingContext(),
              });
              nextSelectedProjectId = startupLoc.projectId;
              selectedProjectIdRef.current = startupLoc.projectId;
              setSelectedProjectIdState(startupLoc.projectId);
              writePersistedSelectedProjectId(startupLoc.projectId);
              setActiveTabState(startupLoc.activeTab);
              setProjectViewModeState(startupLoc.viewMode);
            }
          }
        } else if (projectsRes.status === "fulfilled") {
          const prevSelected = selectedProjectIdRef.current;
          const prevStillValid =
            prevSelected !== "all" &&
            nextProjects.some((p) => p.id === prevSelected);
          if (prevSelected !== "all" && !prevStillValid) {
            nextSelectedProjectId = "all";
            selectedProjectIdRef.current = "all";
            setSelectedProjectIdState("all");
            writePersistedSelectedProjectId("all");
            setActiveTabState("global_board");
          }
        }

        const coreFailedCount = [projectsRes, overviewRes].filter(
          (r) => r.status === "rejected",
        ).length;

        if (
          activeUser &&
          (projectsRes.status === "fulfilled" ||
            overviewRes.status === "fulfilled")
        ) {
          writeWorkspaceSnapshot({
            user: activeUser,
            producerMemberId: producerMemberIdRef.current,
            projects: nextProjects,
            dispatchOverview: nextOverview,
            selectedProjectId: nextSelectedProjectId,
          });
        }

        if (coreFailedCount > 0) {
          setSyncStatus("error");
          setSyncError(
            nextProjects.length > 0
              ? "部分数据同步失败，已保留上次内容，正在自动重连…"
              : "连接控制面失败，无法加载项目数据，请检查网络后重试",
          );
        } else {
          setSyncStatus("idle");
          setSyncError(null);
          setLastSyncedAt(Date.now());
          autoRetryAttemptRef.current = 0;
          if (autoRetryTimerRef.current) {
            clearTimeout(autoRetryTimerRef.current);
            autoRetryTimerRef.current = null;
          }
        }

        const activeKeys = Array.from(dagCacheKeysRef.current);
        if (activeKeys.length > 0) {
          await Promise.allSettled(
            activeKeys.map(async (pid) => {
              const dag = await api.getProjectDag(pid);
              if (dag && Array.isArray(dag.tasks)) {
                setDagByProject((prev) => ({ ...prev, [pid]: dag }));
              }
            }),
          );
        }
      } finally {
        setLoadingData(false);
      }
    },
    [handleUnauthorizedSession, refreshSubscriptionUsage, setSelectedProjectId],
  );

  const refreshOnboarding = useCallback(async (): Promise<OnboardingState | null> => {
    if (typeof api.getOnboarding !== "function") {
      return null;
    }
    try {
      const res = await api.getOnboarding();
      if (res && typeof res.required === "boolean") {
        setOnboardingState(res);
        setOnboardingOpen(res.required === true);
        return res;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const updateOnboarding = useCallback(
    async (patch: PatchOnboardingBody): Promise<OnboardingState | null> => {
      if (typeof api.updateOnboarding !== "function") {
        return null;
      }
      const res = await api.updateOnboarding(patch);
      if (res && typeof res.required === "boolean") {
        setOnboardingState(res);
        setOnboardingOpen(res.required === true);
        return res;
      }
      return null;
    },
    [],
  );

  const reopenOnboarding = useCallback(async () => {
    try {
      const res = await updateOnboarding({
        action: "reopen",
        currentStep: "welcome",
      });
      if (res) {
        setOnboardingOpen(true);
      }
    } catch {
      setOnboardingOpen(true);
    }
  }, [updateOnboarding]);

  const refreshAll = useCallback(
    async (overrideUser?: User | null) => {
      if (overrideUser !== undefined) {
        refreshAllOverrideUserRef.current = overrideUser;
      }
      if (refreshAllInFlightRef.current) {
        refreshAllDirtyRef.current = true;
        return refreshAllInFlightRef.current;
      }
      const run = (async () => {
        do {
          refreshAllDirtyRef.current = false;
          const nextOverride = refreshAllOverrideUserRef.current;
          refreshAllOverrideUserRef.current = undefined;
          await executeRefreshAllOnce(nextOverride);
        } while (refreshAllDirtyRef.current);
      })();
      refreshAllInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (refreshAllInFlightRef.current === run) {
          refreshAllInFlightRef.current = null;
        }
      }
    },
    [executeRefreshAllOnce],
  );

  const wakeDesktopLocalServerDetailed = useCallback(
    async (
      force: boolean,
    ): Promise<{
      ok: boolean;
      error: string | null;
      serverLogPath: string | null;
      launchLogPath: string | null;
      serverUrl: string | null;
    }> => {
      if (
        !isDesktopRuntime() ||
        Boolean(getRelayAccessToken()) ||
        !isLocalLoopbackServerUrl()
      ) {
        return {
          ok: false,
          error: null,
          serverLogPath: desktopServerLogPathRef.current,
          launchLogPath: null,
          serverUrl: null,
        };
      }
      const now = Date.now();
      if (!force && now - lastDesktopServerWakeAtRef.current < 15_000) {
        return {
          ok: false,
          error: desktopServerErrorRef.current,
          serverLogPath: desktopServerLogPathRef.current,
          launchLogPath: null,
          serverUrl: null,
        };
      }
      lastDesktopServerWakeAtRef.current = now;
      const res = await ensureDesktopLocalServer().catch((err) => ({
        localServerAvailable: false,
        localServerRunning: false,
        error: err instanceof Error ? err.message : String(err),
        serverLogPath: null,
        launchLogPath: null,
        corsAllowsElectron: null,
        serverVersion: null,
        serverPid: null,
        staleServer: null,
        serverUrl: undefined,
      }));
      const serverLogPath = res && "serverLogPath" in res ? (res.serverLogPath ?? null) : null;
      const launchLogPath = res && "launchLogPath" in res ? (res.launchLogPath ?? null) : null;
      if (serverLogPath) {
        desktopServerLogPathRef.current = serverLogPath;
        setDesktopServerLogPath(serverLogPath);
      }
      if (launchLogPath) {
        setDesktopLaunchLogPath(launchLogPath);
      }
      const corsBlocked =
        Boolean(res && "corsAllowsElectron" in res && res.corsAllowsElectron === false);
      const staleInfo =
        res && "staleServer" in res ? (res.staleServer ?? null) : null;
      desktopStaleServerRef.current = staleInfo;
      setDesktopStaleServer(staleInfo);
      setDesktopServerCorsBlocked(corsBlocked);
      const explicitErr = res?.error ?? null;
      const ok =
        Boolean(res?.localServerRunning ?? res?.localServerAvailable) &&
        !explicitErr &&
        !corsBlocked;
      if (ok) {
        const hadDesktopFailure = Boolean(
          desktopServerErrorRef.current || desktopStaleServerRef.current,
        );
        desktopServerErrorRef.current = null;
        desktopStaleServerRef.current = null;
        setDesktopServerError(null);
        setDesktopStaleServer(null);
        setDesktopServerCorsBlocked(false);
        if (hadDesktopFailure) {
          setLocalServerRecoveredSeq((n) => n + 1);
        }
        return {
          ok: true,
          error: null,
          serverLogPath: serverLogPath ?? desktopServerLogPathRef.current,
          launchLogPath,
          serverUrl: res?.serverUrl ?? null,
        };
      }
      const errText =
        explicitErr ||
        (corsBlocked
          ? `检测到旧版不兼容服务端（v${(res && "serverVersion" in res && res.serverVersion) || "unknown"}），未允许桌面端跨域访问，请点击「结束旧服务并重试」或结束旧 node.exe 进程后重试`
          : "本地控制面服务未能启动，请点击重试或查看日志");
      desktopServerErrorRef.current = errText;
      setDesktopServerError(errText);
      return {
        ok: false,
        error: errText,
        serverLogPath: serverLogPath ?? desktopServerLogPathRef.current,
        launchLogPath,
        serverUrl: res?.serverUrl ?? null,
      };
    },
    [],
  );

  const maybeWakeDesktopLocalServer = useCallback(
    async (force: boolean): Promise<boolean> => {
      const result = await wakeDesktopLocalServerDetailed(force);
      return result.ok;
    },
    [wakeDesktopLocalServerDetailed],
  );

  const retryDesktopLocalServer = useCallback(async (): Promise<boolean> => {
    setDesktopServerStatusNotice("正在重新拉起本地控制面服务...");
    const ok = await maybeWakeDesktopLocalServer(true);
    setDesktopServerStatusNotice(null);
    return ok;
  }, [maybeWakeDesktopLocalServer]);

  const stopStaleDesktopServerAndRetry = useCallback(async (): Promise<boolean> => {
    if (
      !isDesktopRuntime() ||
      Boolean(getRelayAccessToken()) ||
      !isLocalLoopbackServerUrl()
    ) {
      return false;
    }
    setDesktopServerStatusNotice("正在结束旧版服务端并启动新版服务...");
    try {
      const res = await stopStaleDesktopServerAndRetryRuntime(
        desktopStaleServerRef.current?.pid ?? null,
      ).catch((err) => ({
        localServerAvailable: false,
        localServerRunning: false,
        error: err instanceof Error ? err.message : String(err),
        serverLogPath: null,
        launchLogPath: null,
        corsAllowsElectron: null,
        serverVersion: null,
        serverPid: null,
        staleServer: desktopStaleServerRef.current,
        serverUrl: undefined,
      }));
      const serverLogPath = res && "serverLogPath" in res ? (res.serverLogPath ?? null) : null;
      const launchLogPath = res && "launchLogPath" in res ? (res.launchLogPath ?? null) : null;
      if (serverLogPath) {
        desktopServerLogPathRef.current = serverLogPath;
        setDesktopServerLogPath(serverLogPath);
      }
      if (launchLogPath) {
        setDesktopLaunchLogPath(launchLogPath);
      }
      const corsBlocked =
        Boolean(res && "corsAllowsElectron" in res && res.corsAllowsElectron === false);
      const staleInfo =
        res && "staleServer" in res ? (res.staleServer ?? null) : null;
      const explicitErr = res?.error ?? null;
      const ok =
        Boolean(res?.localServerRunning ?? res?.localServerAvailable) &&
        !explicitErr &&
        !corsBlocked;
      if (ok) {
        desktopServerErrorRef.current = null;
        desktopStaleServerRef.current = null;
        setDesktopServerError(null);
        setDesktopStaleServer(null);
        setDesktopServerCorsBlocked(false);
        setLocalServerRecoveredSeq((n) => n + 1);
        return true;
      }
      desktopStaleServerRef.current = staleInfo;
      setDesktopStaleServer(staleInfo);
      setDesktopServerCorsBlocked(corsBlocked);
      const errText =
        explicitErr ||
        (corsBlocked
          ? `检测到旧版不兼容服务端（v${(res && "serverVersion" in res && res.serverVersion) || "unknown"}），未允许桌面端跨域访问，请点击「结束旧服务并重试」或手动结束旧 node.exe 进程后重试`
          : "结束旧版服务端或启动新版服务失败，请查看日志");
      desktopServerErrorRef.current = errText;
      setDesktopServerError(errText);
      return false;
    } finally {
      setDesktopServerStatusNotice(null);
    }
  }, []);

  const scheduleSyncAutoRetry = useCallback(() => {
    if (
      authStatusRef.current !== "authenticated" ||
      autoRetryTimerRef.current
    ) {
      return;
    }
    const delays = [1500, 3000, 6000, 15000];
    const attempt = autoRetryAttemptRef.current;
    const delayMs = delays[Math.min(attempt, delays.length - 1)] ?? 15000;
    autoRetryAttemptRef.current = attempt + 1;
    autoRetryTimerRef.current = setTimeout(() => {
      autoRetryTimerRef.current = null;
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      const runRetry = async () => {
        if (
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const woke = await maybeWakeDesktopLocalServer(false);
          if (woke) {
            wsClientRef.current?.reconnectNow({
              verifyOpenSocket: true,
              pongTimeoutMs: 3000,
            });
          }
        }
        await refreshAll().catch(() => undefined);
        bumpActiveProjectViews();
        if (syncStatusRef.current === "error") {
          scheduleSyncAutoRetry();
        }
      };
      void runRetry();
    }, delayMs);
  }, [bumpActiveProjectViews, maybeWakeDesktopLocalServer, refreshAll]);

  const recoverConnectionAndSync = useCallback(
    async (
      reason: "foreground" | "online" | "ws_reconnect" | "manual",
      backgroundDurationMs = 0,
    ) => {
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (recoverInFlightRef.current) {
        return recoverInFlightRef.current;
      }
      const run = (async () => {
        const wasSyncError = syncStatusRef.current === "error";
        setSyncStatus("syncing");
        if (
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl() &&
          (reason === "manual" ||
            wsStatusRef.current !== "connected" ||
            wasSyncError)
        ) {
          await maybeWakeDesktopLocalServer(reason === "manual");
        }
        const hasDualProfiles =
          Boolean(getSavedLanProfile()) || Boolean(getSavedRelayBackup());
        const shouldCheckChannel =
          (isCapacitorRuntime() || hasDualProfiles) &&
          (wsStatusRef.current !== "connected" ||
            reason === "online" ||
            reason === "manual" ||
            backgroundDurationMs >= 5000);

        let channelSwitched = false;
        if (shouldCheckChannel) {
          const res = await resolvePreferredConnection({
            timeoutMs: reason === "manual" ? 2000 : 1400,
          }).catch(() => null);
          if (res) {
            setConnectionChannel(res.channel);
            channelSwitched = res.switched;
          }
        }

        if (channelSwitched) {
          wsClientRef.current?.disconnect();
          wsClientRef.current?.connect();
        } else if (reason !== "ws_reconnect") {
          wsClientRef.current?.reconnectNow({
            verifyOpenSocket: true,
            pongTimeoutMs: 3000,
          });
        }

        await refreshAll().catch(() => undefined);
        bumpActiveProjectViews();
        if (syncStatusRef.current === "error") {
          scheduleSyncAutoRetry();
        }
      })();
      recoverInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (recoverInFlightRef.current === run) {
          recoverInFlightRef.current = null;
        }
      }
    },
    [
      bumpActiveProjectViews,
      maybeWakeDesktopLocalServer,
      refreshAll,
      scheduleSyncAutoRetry,
    ],
  );

  const retrySyncNow = useCallback(async () => {
    autoRetryAttemptRef.current = 0;
    await recoverConnectionAndSync("manual");
  }, [recoverConnectionAndSync]);

  const refreshHealthz = useCallback(async (force = false): Promise<HealthzStatus | null> => {
    const now = Date.now();
    if (!force && now - lastHealthzFetchAtRef.current < 5_000) {
      return healthzRef.current;
    }
    lastHealthzFetchAtRef.current = now;
    try {
      const res = await api.getHealthz();
      healthzRef.current = res;
      setHealthz(res);
      return res;
    } catch {
      return healthzRef.current;
    }
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    void refreshHealthz(true);
    const timer = window.setInterval(() => {
      void refreshHealthz(true);
    }, 60_000);
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void refreshHealthz(false);
      }
    };
    const onSwUpdateReady = () => {
      void refreshHealthz(true);
    };
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener(GS_WEB_UPDATE_READY_EVENT, onSwUpdateReady);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener(GS_WEB_UPDATE_READY_EVENT, onSwUpdateReady);
    };
  }, [authStatus, refreshHealthz]);

  const beginServerRestartRecovery = useCallback(
    (params: {
      previousServerStartedAt: number | null;
      previousWebBuildId?: string | null;
      activeTasksCount: number;
      reason?: string | null;
    }) => {
      if (serverRestartClearTimerRef.current) {
        clearTimeout(serverRestartClearTimerRef.current);
        serverRestartClearTimerRef.current = null;
      }
      serverRestartAbortRef.current?.abort();
      const controller = new AbortController();
      serverRestartAbortRef.current = controller;
      const prevWebBuildId =
        params.previousWebBuildId ?? healthzRef.current?.webBuildId ?? null;

      setServerRestartState({
        phase: "restarting",
        activeTasksCount: params.activeTasksCount,
        reason: params.reason ?? null,
        startedAt: Date.now(),
        message: formatServerRestartBannerCopy({
          phase: "restarting",
          activeTasksCount: params.activeTasksCount,
        }),
      });

      void (async () => {
        const result = await waitForServerRestartRecovery({
          previousServerStartedAt: params.previousServerStartedAt,
          fetchHealthz: () => api.getHealthz(),
          pollIntervalMs:
            typeof window !== "undefined" &&
            (window as unknown as { __GS_TEST_FAST_POLL__?: boolean })
              .__GS_TEST_FAST_POLL__
              ? 20
              : 600,
          timeoutMs: 30_000,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        if (result.recovered) {
          if (result.healthz) {
            healthzRef.current = result.healthz;
            setHealthz(result.healthz);
          }
          const resumedTasks =
            result.healthz?.continuity?.activeTasksCount ?? params.activeTasksCount;
          setSyncError(null);
          wsClientRef.current?.reconnectNow({
            verifyOpenSocket: true,
            pongTimeoutMs: 2500,
          });
          await refreshAll().catch(() => undefined);
          bumpActiveProjectViews();
          setServerRestartState({
            phase: "reconnected",
            activeTasksCount: resumedTasks,
            reason: params.reason ?? null,
            startedAt: Date.now(),
            message: formatServerRestartBannerCopy({
              phase: "reconnected",
              activeTasksCount: resumedTasks,
            }),
          });
          const nextWebBuildId = result.healthz?.webBuildId ?? null;
          if (
            !isNativeAppRuntime() &&
            prevWebBuildId &&
            nextWebBuildId &&
            prevWebBuildId !== nextWebBuildId
          ) {
            triggerGuardedChunkReload("server_restart_web_build_changed", {
              reload: () => {
                void reloadClientUiOnly();
              },
            });
          }
          serverRestartClearTimerRef.current = setTimeout(() => {
            serverRestartClearTimerRef.current = null;
            setServerRestartState(INITIAL_SERVER_RESTART_STATE);
          }, 5000);
        } else {
          setServerRestartState(INITIAL_SERVER_RESTART_STATE);
        }
      })();
    },
    [bumpActiveProjectViews, refreshAll],
  );

  const triggerServerRestart = useCallback(
    async (
      reason = "manual_server_restart",
      options?: { mode?: "immediate" | "drain"; drainTimeoutMs?: number },
    ) => {
      const preHealth = await api.getHealthz().catch(() => null);
      const previousServerStartedAt = preHealth?.serverStartedAt ?? null;
      const previousWebBuildId = preHealth?.webBuildId ?? healthzRef.current?.webBuildId ?? null;
      const preActiveTasks = preHealth?.continuity?.activeTasksCount ?? 0;

      const isLocalDesktop =
        isDesktopRuntime() && !getRelayAccessToken() && isLocalLoopbackServerUrl();

      if (isLocalDesktop) {
        // 先广播给同机/局域网所有客户端进入平滑重连横幅，再触发桌面壳重启本地服务端
        await api.announceServerRestart(reason).catch(() => undefined);
        beginServerRestartRecovery({
          previousServerStartedAt,
          previousWebBuildId,
          activeTasksCount: preActiveTasks,
          reason,
        });
        const res = await restartDesktopLocalServer();
        if (!res.ok) {
          serverRestartAbortRef.current?.abort();
          setServerRestartState(INITIAL_SERVER_RESTART_STATE);
          return {
            ok: false,
            message: res.error || "重启本地服务端失败",
            activeTasksCount: preActiveTasks,
          };
        }
        const postHealth = await refreshHealthz(true);
        const resumedTasks =
          postHealth?.continuity?.activeTasksCount ?? preActiveTasks;
        return {
          ok: true,
          message:
            resumedTasks > 0
              ? `本地服务端已重启并重新连接，${resumedTasks} 项进行中任务已自动续跑`
              : "本地服务端已重启并切换至最新运行版本",
          activeTasksCount: resumedTasks,
        };
      }

      const res = await api.restartServer(reason, options);
      const activeTasksCount =
        res.continuity?.activeTasksCount ?? preActiveTasks;
      if (!res.ok) {
        return {
          ok: false,
          message: res.message || "当前部署环境不支持远程自动重启",
          activeTasksCount,
        };
      }
      beginServerRestartRecovery({
        previousServerStartedAt: res.serverStartedAt ?? previousServerStartedAt,
        previousWebBuildId,
        activeTasksCount,
        reason,
      });
      return {
        ok: true,
        message:
          res.restartStrategy === "drain"
            ? res.message
            : activeTasksCount > 0
              ? `服务端正在平滑重启，${activeTasksCount} 项进行中任务将在重启后自动续跑，客户端保持打开并自动重连`
              : res.message || "服务端正在平滑重启，请稍候数秒自动重连",
        activeTasksCount,
      };
    },
    [beginServerRestartRecovery, refreshHealthz],
  );

  const triggerSelfRebuildAndRestart = useCallback(
    async (options?: { reason?: string; mode?: "immediate" | "drain" }) => {
      const preHealth = await api.getHealthz().catch(() => null);
      const previousServerStartedAt = preHealth?.serverStartedAt ?? null;
      const previousWebBuildId = preHealth?.webBuildId ?? healthzRef.current?.webBuildId ?? null;
      const preActiveTasks = preHealth?.continuity?.activeTasksCount ?? 0;

      const res = await api.selfRebuildAndRestart(options);
      if (res.ok && res.phase === "restarting") {
        beginServerRestartRecovery({
          previousServerStartedAt: res.serverStartedAt ?? previousServerStartedAt,
          previousWebBuildId,
          activeTasksCount: res.continuity?.activeTasksCount ?? preActiveTasks,
          reason: options?.reason ?? "self_rebuild_and_restart",
        });
      }
      return {
        ok: res.ok,
        phase: res.phase,
        message: res.message,
        buildOutput: res.buildOutput,
      };
    },
    [beginServerRestartRecovery],
  );

  const triggerClientUiReload = useCallback(async () => {
    await reloadClientUiOnly();
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const refreshLanDiscoveryStatus = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser || !checkUserPermission(activeUser, "governance_manage")) {
      setLanDiscoveryStatus(null);
      return;
    }
    try {
      const next = await api.getLanDiscoveryStatus();
      if (
        !next ||
        !Array.isArray(next.pendingRequests) ||
        !Array.isArray(next.pairedDevices)
      ) {
        setLanDiscoveryStatus(null);
        return;
      }
      setLanDiscoveryStatus(next);
      const prevCount = prevLanPendingCountRef.current;
      const curCount = next.pendingRequests.length;
      if (
        notificationsEnabled &&
        prevCount !== null &&
        curCount > prevCount &&
        next.pendingRequests[0]
      ) {
        const req = next.pendingRequests[0];
        void sendNativeNotification(
          "GameStudio · 新移动设备请求连接",
          `${req.deviceName}（核对码 ${req.verificationCode}）等待确认`,
        );
      }
      prevLanPendingCountRef.current = curCount;
    } catch {
      // 忽略权限不足或服务端未启用局域网管理接口时的异常
    }
  }, [notificationsEnabled]);

  const approveLanPairing = useCallback(
    async (requestId: string) => {
      await api.approveLanPairingRequest(requestId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const rejectLanPairing = useCallback(
    async (requestId: string) => {
      await api.rejectLanPairingRequest(requestId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const revokePairedDevice = useCallback(
    async (deviceRecordId: string) => {
      await api.revokePairedDevice(deviceRecordId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const handleWsEvent = useCallback(
    (ev: ServerToWebEvent) => {
      switch (ev.type) {
        case "transcript.delta": {
          const entry: TranscriptDeltaEntry = {
            runId: ev.runId,
            taskId: ev.taskId,
            seq: ev.seq,
            eventKind: ev.eventKind,
            text: ev.text,
            toolName: ev.toolName,
            toolCallId: ev.toolCallId,
            payload: ev.payload,
            ts: ev.ts,
          };
          setTranscriptDeltasByRun((prev) => {
            const existing = prev[ev.runId] ?? [];
            if (
              ev.eventKind === "session_init" &&
              existing.some((item) => item.seq === ev.seq)
            ) {
              return { ...prev, [ev.runId]: [entry] };
            }
            if (existing.some((item) => item.seq === ev.seq)) {
              return prev;
            }
            const next = [...existing, entry].sort((a, b) => a.seq - b.seq);
            return { ...prev, [ev.runId]: next };
          });
          if (ev.eventKind === "turn_done") {
            bumpTaskVersion(ev.taskId);
          }
          break;
        }
        case "discussion.delta": {
          const entry: DiscussionDeltaEntry = {
            discussionId: ev.discussionId,
            runId: ev.runId,
            seq: ev.seq,
            eventKind: ev.eventKind,
            text: ev.text,
            toolName: ev.toolName,
            toolCallId: ev.toolCallId,
            payload: ev.payload,
            ts: ev.ts,
          };
          setDiscussionDeltasById((prev) => {
            const existing = prev[ev.discussionId] ?? [];
            if (
              existing.some(
                (item) => item.runId === ev.runId && item.seq === ev.seq,
              )
            ) {
              return prev;
            }
            const next = [
              ...existing.filter((item) => item.runId === ev.runId),
              entry,
            ].sort((a, b) => a.seq - b.seq);
            return { ...prev, [ev.discussionId]: next };
          });
          if (ev.eventKind === "turn_done") {
            bumpDiscussionVersion(ev.discussionId);
          }
          break;
        }
        case "discussion.updated": {
          if (ev.activeRunId === null) {
            setDiscussionDeltasById((prev) => {
              if (!(ev.discussionId in prev)) return prev;
              const copy = { ...prev };
              delete copy[ev.discussionId];
              return copy;
            });
          }
          bumpDiscussionVersion(ev.discussionId);
          void refreshDiscussions().catch(() => undefined);
          break;
        }
        case "workflow.updated": {
          void refreshWorkflows().catch(() => undefined);
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
          }
          break;
        }
        case "task.updated": {
          setDagByProject((prev) => {
            const dag = prev[ev.projectId];
            if (!dag) {
              return prev;
            }
            const nextTasks = dag.tasks.map((t) =>
              t.id === ev.taskId
                ? {
                    ...t,
                    status: ev.status,
                    ...(ev.progressPct !== undefined
                      ? { progressPct: ev.progressPct }
                      : {}),
                    ...(ev.statusSummary !== undefined
                      ? { statusSummary: ev.statusSummary }
                      : {}),
                    updatedAt: ev.ts,
                  }
                : t,
            );
            return { ...prev, [ev.projectId]: { ...dag, tasks: nextTasks } };
          });
          bumpTaskVersion(ev.taskId);
          scheduleRefreshChats();
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
          }
          break;
        }
        case "run.updated": {
          setSettledRunIds((prev) => {
            const isSettled =
              ev.status === "succeeded" ||
              ev.status === "failed" ||
              ev.status === "cancelled" ||
              ev.status === "lost" ||
              ev.status === "waiting_input" ||
              ev.status === "paused_gate" ||
              ev.status === "waiting_reply";
            if (isSettled) {
              if (prev[ev.runId]) return prev;
              return { ...prev, [ev.runId]: true };
            }
            if (!(ev.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[ev.runId];
            return copy;
          });
          setChats((prev) =>
            prev.map((c) =>
              c.latestRun && c.latestRun.id === ev.runId
                ? {
                    ...c,
                    latestRun: {
                      ...c.latestRun,
                      status: ev.status,
                      ...(ev.externalSessionId !== undefined
                        ? { externalSessionId: ev.externalSessionId }
                        : {}),
                    },
                  }
                : c,
            ),
          );
          bumpTaskVersion(ev.taskId);
          scheduleRefreshChats();
          break;
        }
        case "blocker.updated":
        case "gate.updated": {
          bumpTaskVersion(ev.taskId);
          scheduleRefreshInbox();
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
          }
          break;
        }
        case "lock.updated": {
          void api
            .listLocks()
            .then((snap) => setLocks(snap))
            .catch(() => undefined);
          break;
        }
        case "runner.updated": {
          void api
            .listRunners()
            .then((res) => setRunners(res.runners))
            .catch(() => undefined);
          break;
        }
        case "dispatch.updated": {
          bumpDispatchVersion(ev.projectId);
          setGlobalBoardVersion((v) => v + 1);
          scheduleRefreshDispatch();
          break;
        }
        case "work_item.updated": {
          bumpWorkItemsVersion(ev.projectId);
          setGlobalBoardVersion((v) => v + 1);
          break;
        }
        case "org.member.updated": {
          setOrgMembersVersionByProject((prev) => ({
            ...prev,
            [ev.projectId]: (prev[ev.projectId] ?? 0) + 1,
          }));
          break;
        }
        case "org.message.created": {
          setOrgMessagesVersionByProject((prev) => ({
            ...prev,
            [ev.projectId]: (prev[ev.projectId] ?? 0) + 1,
          }));
          setOrgInboxVersion((v) => v + 1);
          break;
        }
        case "org.inbox.updated": {
          setOrgInboxVersion((v) => v + 1);
          setUnreadOrgMentions(ev.unreadMentions ?? 0);
          break;
        }
        case "bot_turn.updated": {
          setOrgTurnsVersionByProject((prev) => ({
            ...prev,
            [ev.projectId]: (prev[ev.projectId] ?? 0) + 1,
          }));
          setOrgMembersVersionByProject((prev) => ({
            ...prev,
            [ev.projectId]: (prev[ev.projectId] ?? 0) + 1,
          }));
          break;
        }
        case "studio_dispatch.updated": {
          bumpGlobalDispatchVersion();
          const affected = ev.affectedProjectIds ?? [];
          for (const pid of affected) {
            bumpDispatchVersion(pid);
          }
          if (
            affected.some(
              (pid) => !projectsRef.current.some((proj) => proj.id === pid),
            )
          ) {
            void api
              .listProjects()
              .then((projRes) => {
                if (Array.isArray(projRes?.projects)) {
                  projectsRef.current = projRes.projects;
                  setProjects(projRes.projects);
                }
              })
              .catch(() => undefined);
          }
          scheduleRefreshDispatch();
          break;
        }
        case "worker.stream": {
          const listeners = workerStreamListenersRef.current.get(ev.ticketId);
          if (listeners && listeners.size > 0) {
            const payload = {
              projectId: ev.projectId,
              ticketId: ev.ticketId,
              assignmentId: ev.assignmentId ?? null,
              entry: ev.entry,
              liveActivity: ev.liveActivity ?? null,
              ts: ev.ts,
            };
            for (const fn of listeners) {
              try {
                fn(payload);
              } catch {}
            }
          }
          const committed = liveWorkerActivityByTicketRef.current[ev.ticketId];
          const latestBase =
            pendingWorkerActivityByTicketRef.current[ev.ticketId] ?? committed;
          const nowTs = ev.ts || Date.now();
          const derivedPhase: WorkerLiveActivityProtocol["phase"] =
            ev.entry.kind === "tool_call" && ev.entry.toolStatus === "running"
              ? "tool_running"
              : ev.entry.kind === "thinking"
                ? "thinking"
                : ev.entry.kind === "assistant_message"
                  ? "responding"
                  : latestBase?.activity.phase ?? "thinking";
          const activity: WorkerLiveActivityProtocol = ev.liveActivity
            ? ev.liveActivity
            : {
                phase: derivedPhase,
                currentToolTitle:
                  derivedPhase === "tool_running"
                    ? `${ev.entry.toolTitle ?? "tool"}${ev.entry.toolInputSummary ? ` ${ev.entry.toolInputSummary}` : ""}`.trim()
                    : null,
                lastEventAt: nowTs,
                phaseStartedAt:
                  latestBase?.activity.phase === derivedPhase
                    ? latestBase.activity.phaseStartedAt
                    : nowTs,
                toolCallCount:
                  (latestBase?.activity.toolCallCount ?? 0) +
                  (ev.entry.kind === "tool_call" && ev.entry.subject === "tool_call" ? 1 : 0),
                consecutiveFailureStreak: latestBase?.activity.consecutiveFailureStreak ?? 0,
              };
          const nextSnippet =
            summarizeStreamEntrySnippet(ev.entry) ?? latestBase?.latestSnippet ?? null;
          const nextSnapshot: LiveWorkerActivitySnapshot = {
            projectId: ev.projectId,
            ticketId: ev.ticketId,
            activity,
            latestSnippet: nextSnippet,
            updatedAt: nowTs,
          };

          if (committed) {
            const phaseUnchanged = committed.activity.phase === activity.phase;
            const toolUnchanged =
              (committed.activity.currentToolTitle ?? null) ===
              (activity.currentToolTitle ?? null);
            const countUnchanged =
              committed.activity.toolCallCount === activity.toolCallCount &&
              committed.activity.consecutiveFailureStreak ===
                activity.consecutiveFailureStreak;
            if (phaseUnchanged && toolUnchanged && countUnchanged) {
              if (committed.latestSnippet === nextSnippet) {
                break;
              }
              const elapsed = nowTs - committed.updatedAt;
              if (elapsed < 500) {
                pendingWorkerActivityByTicketRef.current[ev.ticketId] = nextSnapshot;
                if (!workerActivityTrailingTimersRef.current[ev.ticketId]) {
                  const ticketId = ev.ticketId;
                  const delayMs = Math.max(16, 500 - Math.max(0, elapsed));
                  workerActivityTrailingTimersRef.current[ticketId] = setTimeout(() => {
                    delete workerActivityTrailingTimersRef.current[ticketId];
                    const pending = pendingWorkerActivityByTicketRef.current[ticketId];
                    delete pendingWorkerActivityByTicketRef.current[ticketId];
                    if (!pending) return;
                    liveWorkerActivityByTicketRef.current = {
                      ...liveWorkerActivityByTicketRef.current,
                      [ticketId]: pending,
                    };
                    setLiveWorkerActivityByTicketId((prev) => ({
                      ...prev,
                      [ticketId]: pending,
                    }));
                  }, delayMs);
                }
                break;
              }
            }
          }

          const existingTrailingTimer =
            workerActivityTrailingTimersRef.current[ev.ticketId];
          if (existingTrailingTimer) {
            clearTimeout(existingTrailingTimer);
            delete workerActivityTrailingTimersRef.current[ev.ticketId];
          }
          delete pendingWorkerActivityByTicketRef.current[ev.ticketId];
          liveWorkerActivityByTicketRef.current = {
            ...liveWorkerActivityByTicketRef.current,
            [ev.ticketId]: nextSnapshot,
          };
          setLiveWorkerActivityByTicketId((prev) => ({
            ...prev,
            [ev.ticketId]: nextSnapshot,
          }));
          break;
        }
        case "lan.pairing_updated":
        case "lan.device_revoked": {
          void refreshLanDiscoveryStatus();
          break;
        }
        case "plugin.badge_updated": {
          setPluginUtilityBadge(
            ev.pluginId,
            ev.count > 0
              ? { count: ev.count, tone: ev.tone, label: ev.label }
              : null,
          );
          break;
        }
        case "server.restarting": {
          void api
            .getHealthz()
            .catch(() => null)
            .then((hz) => {
              beginServerRestartRecovery({
                previousServerStartedAt: hz?.serverStartedAt ?? null,
                activeTasksCount: ev.activeTasksCount,
                reason: ev.reason,
              });
            });
          break;
        }
      }
    },
    [
      beginServerRestartRecovery,
      bumpDiscussionVersion,
      bumpDispatchVersion,
      bumpGlobalDispatchVersion,
      bumpTaskVersion,
      refreshDiscussions,
      refreshLanDiscoveryStatus,
      refreshWorkflows,
      scheduleRefreshChats,
      scheduleRefreshDag,
      scheduleRefreshDispatch,
      scheduleRefreshInbox,
    ],
  );

  handleWsEventRef.current = handleWsEvent;

  useEffect(() => {
    const client = new StudioWsClient();
    wsClientRef.current = client;
    const unsubStatus = client.onStatusChange(setWsStatus);
    const unsubEvent = client.onEvent((ev) => {
      handleWsEventRef.current(ev);
    });
    const unsubRevoked = client.onRevoked((reason) => {
      handleUnauthorizedSession(
        reason === "DEVICE_REPAIRED"
          ? "该设备已在其他会话中重新配对，请重新确认连接。"
          : "当前设备的局域网授权已在桌面端撤销，请重新配对授权。",
      );
    });

    return () => {
      clearScheduledRefreshes();
      serverRestartAbortRef.current?.abort();
      if (serverRestartClearTimerRef.current) {
        clearTimeout(serverRestartClearTimerRef.current);
        serverRestartClearTimerRef.current = null;
      }
      unsubStatus();
      unsubEvent();
      unsubRevoked();
      client.disconnect();
      wsClientRef.current = null;
    };
  }, [clearScheduledRefreshes, handleUnauthorizedSession]);

  useEffect(() => {
    const prevStatus = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;

    if (authStatus !== "authenticated") {
      if (authStatus === "unauthenticated") {
        hasConnectedOnceRef.current = false;
      }
      return;
    }

    if (wsStatus === "connected") {
      const needsResyncAfterReconnect =
        (hasConnectedOnceRef.current &&
          (prevStatus === "disconnected" || prevStatus === "connecting")) ||
        projectsRef.current.length === 0 ||
        syncStatusRef.current === "error";
      if (needsResyncAfterReconnect) {
        void refreshAll()
          .then(() => {
            bumpActiveProjectViews();
            if (syncStatusRef.current === "error") {
              scheduleSyncAutoRetry();
            }
          })
          .catch(() => undefined);
      }
      hasConnectedOnceRef.current = true;
    } else if (
      wsStatus === "disconnected" &&
      prevStatus === "connected" &&
      hasConnectedOnceRef.current
    ) {
      setSyncStatus("error");
      scheduleSyncAutoRetry();
    }
  }, [
    wsStatus,
    authStatus,
    refreshAll,
    bumpActiveProjectViews,
    scheduleSyncAutoRetry,
  ]);

  useEffect(() => {
    return subscribeUnauthorizedApi(() => {
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (unauthorizedProbeInFlightRef.current) {
        return;
      }
      const probe = (async () => {
        try {
          await api.me();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            handleUnauthorizedSession(
              "当前登录会话已过期或授权已失效，请重新登录。",
            );
          }
        }
      })().finally(() => {
        if (unauthorizedProbeInFlightRef.current === probe) {
          unauthorizedProbeInFlightRef.current = null;
        }
      });
      unauthorizedProbeInFlightRef.current = probe;
    });
  }, [handleUnauthorizedSession]);

  useEffect(() => {
    return subscribeDesktopServerRecovered((payload) => {
      if (
        typeof payload?.port === "number" &&
        Number.isInteger(payload.port) &&
        payload.port > 0 &&
        payload.port <= 65535 &&
        isLocalLoopbackServerUrl()
      ) {
        setServerBaseUrl(`http://127.0.0.1:${payload.port}`);
      }
      desktopServerErrorRef.current = null;
      desktopStaleServerRef.current = null;
      setDesktopServerError(null);
      setDesktopStaleServer(null);
      setDesktopServerCorsBlocked(false);
      setDesktopServerStatusNotice(null);
      setLocalServerRecoveredSeq((n) => n + 1);
      if (authStatusRef.current === "authenticated") {
        void recoverConnectionAndSync("online");
        return;
      }
      if (
        authStatusRef.current === "unauthenticated" &&
        getAppSessionToken()
      ) {
        void api
          .me()
          .then(async (meRes) => {
            userRef.current = meRes.user;
            producerMemberIdRef.current = meRes.producerMemberId;
            setUser(meRes.user);
            setProducerMemberId(meRes.producerMemberId);
            setCurrentMemberId(meRes.memberId ?? meRes.producerMemberId);
            setConnectionChannel(getActiveConnectionChannel());
            setAuthStatus("authenticated");
            wsClientRef.current?.connect();
            await refreshAll(meRes.user).catch(() => undefined);
            void refreshOrgFeatureFlags();
            await refreshLanDiscoveryStatus().catch(() => undefined);
          })
          .catch(() => undefined);
      }
    });
  }, [recoverConnectionAndSync, refreshAll, refreshLanDiscoveryStatus, setAuthStatus]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    return subscribeAppLifecycle({
      onForeground: ({ backgroundDurationMs, source }) => {
        void recoverConnectionAndSync(
          source === "online" ? "online" : "foreground",
          backgroundDurationMs,
        );
      },
    });
  }, [authStatus, recoverConnectionAndSync]);

  useEffect(() => {
    const totalPending =
      dispatchOverview.pendingDecisions.length +
      inbox.blockers.length +
      inbox.gates.length;
    if (authStatus !== "authenticated") {
      prevDecisionCountRef.current = null;
      void syncNativeBadge(0);
      return;
    }
    void syncNativeBadge(totalPending);
    const prev = prevDecisionCountRef.current;
    const currentDecisions = dispatchOverview.pendingDecisions.length;
    if (notificationsEnabled && prev !== null && currentDecisions > prev) {
      const latest = dispatchOverview.pendingDecisions[0];
      if (latest) {
        void sendNativeNotification(
          `GameStudio · ${latest.projectName} 待你拍板`,
          latest.title,
        );
      }
    }
    prevDecisionCountRef.current = currentDecisions;
  }, [
    authStatus,
    notificationsEnabled,
    dispatchOverview.pendingDecisions,
    inbox.blockers.length,
    inbox.gates.length,
  ]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    const intervalMs = wsStatus === "connected" ? 45_000 : 10_000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      void refreshRuntimeAndDispatch().catch(() => undefined);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [authStatus, wsStatus, refreshRuntimeAndDispatch]);

  useEffect(() => {
    let active = true;
    const hydrateFromSnapshot = (
      snapshot: NonNullable<ReturnType<typeof readWorkspaceSnapshot>>,
    ) => {
      if (snapshot.projects.length > 0 && projectsRef.current.length === 0) {
        projectsRef.current = snapshot.projects;
        setProjects(snapshot.projects);
      }
      if (
        snapshot.dispatchOverview &&
        (snapshot.dispatchOverview.projects.length > 0 ||
          snapshot.dispatchOverview.pendingDecisions.length > 0) &&
        dispatchOverviewRef.current.projects.length === 0
      ) {
        dispatchOverviewRef.current = snapshot.dispatchOverview;
        setDispatchOverview(snapshot.dispatchOverview);
      }
      if (
        readStartupPreference() !== "global_overview" &&
        selectedProjectIdRef.current === "all" &&
        snapshot.selectedProjectId !== "all"
      ) {
        setSelectedProjectId(snapshot.selectedProjectId);
      }
    };

    const bootstrap = async () => {
      const runtimeInfo = await bootstrapDesktopRuntime();
      if (active && runtimeInfo?.serverLogPath) {
        desktopServerLogPathRef.current = runtimeInfo.serverLogPath;
        setDesktopServerLogPath(runtimeInfo.serverLogPath);
      }
      if (active && runtimeInfo?.launchLogPath) {
        setDesktopLaunchLogPath(runtimeInfo.launchLogPath);
      }
      if (active && runtimeInfo && "staleServer" in runtimeInfo) {
        const staleInfo = runtimeInfo.staleServer ?? null;
        desktopStaleServerRef.current = staleInfo;
        setDesktopStaleServer(staleInfo);
      }
      if (active && runtimeInfo && "corsAllowsElectron" in runtimeInfo) {
        setDesktopServerCorsBlocked(runtimeInfo.corsAllowsElectron === false);
      }
      const shouldAutoWake =
        isDesktopRuntime() &&
        !getRelayAccessToken() &&
        isLocalLoopbackServerUrl() &&
        (runtimeInfo?.localServerRunning === false ||
          runtimeInfo?.corsAllowsElectron === false);
      if (active && !shouldAutoWake && runtimeInfo?.lastServerError) {
        desktopServerErrorRef.current = runtimeInfo.lastServerError;
        setDesktopServerError(runtimeInfo.lastServerError);
      }
      let attemptedDesktopWake = false;
      if (shouldAutoWake) {
        attemptedDesktopWake = true;
        if (active) {
          setDesktopServerStatusNotice(
            runtimeInfo?.corsAllowsElectron === false
              ? "检测到旧版服务端，正在自动停止并切换至新版服务..."
              : "正在启动本地控制面服务...",
          );
        }
        await maybeWakeDesktopLocalServer(true);
        if (active) {
          setDesktopServerStatusNotice(null);
        }
      }
      const hasToken = Boolean(getAppSessionToken());
      const hasDualProfiles =
        Boolean(getSavedLanProfile()) || Boolean(getSavedRelayBackup());
      if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
        const res = await resolvePreferredConnection({ timeoutMs: 1200 }).catch(
          () => null,
        );
        if (active && res) {
          setConnectionChannel(res.channel);
        }
      }

      let meRes: { user: User; producerMemberId: string; memberId?: string };
      try {
        meRes = await api.me();
      } catch (firstErr) {
        if (firstErr instanceof ApiError && firstErr.status === 401) {
          throw firstErr;
        }
        if (
          !attemptedDesktopWake &&
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const woke = await maybeWakeDesktopLocalServer(true);
          if (woke) {
            try {
              meRes = await api.me();
            } catch (desktopRetryErr) {
              if (
                desktopRetryErr instanceof ApiError &&
                desktopRetryErr.status === 401
              ) {
                throw desktopRetryErr;
              }
              const cached = hasToken ? readWorkspaceSnapshot() : null;
              if (active && cached) {
                userRef.current = cached.user;
                producerMemberIdRef.current = cached.producerMemberId;
                setUser(cached.user);
                setProducerMemberId(cached.producerMemberId);
                hydrateFromSnapshot(cached);
                setConnectionChannel(getActiveConnectionChannel());
                setAuthStatus("authenticated");
                setSyncStatus("error");
                setSyncError("本地控制面唤醒中，已恢复上次内容，正在后台重连…");
                wsClientRef.current?.connect();
                scheduleSyncAutoRetry();
                return;
              }
              throw desktopRetryErr;
            }
          } else {
            const cached = hasToken ? readWorkspaceSnapshot() : null;
            if (active && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
              hydrateFromSnapshot(cached);
              setConnectionChannel(getActiveConnectionChannel());
              setAuthStatus("authenticated");
              setSyncStatus("error");
              setSyncError("本地控制面尚未就绪，已恢复上次内容，正在后台拉起…");
              wsClientRef.current?.connect();
              scheduleSyncAutoRetry();
              return;
            }
            throw firstErr;
          }
        } else if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
          const retryChannel = await resolvePreferredConnection({
            timeoutMs: 1600,
          }).catch(() => null);
          if (active && retryChannel) {
            setConnectionChannel(retryChannel.channel);
          }
          try {
            meRes = await api.me();
          } catch (secondErr) {
            if (secondErr instanceof ApiError && secondErr.status === 401) {
              throw secondErr;
            }
            const cached = readWorkspaceSnapshot();
            if (active && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
              hydrateFromSnapshot(cached);
              setConnectionChannel(getActiveConnectionChannel());
              setAuthStatus("authenticated");
              setSyncStatus("error");
              setSyncError("网络连接暂不可达，已恢复上次内容，正在后台重连…");
              wsClientRef.current?.connect();
              scheduleSyncAutoRetry();
              return;
            }
            throw secondErr;
          }
        } else {
          const cached = hasToken ? readWorkspaceSnapshot() : null;
          if (active && cached) {
            userRef.current = cached.user;
            producerMemberIdRef.current = cached.producerMemberId;
            setUser(cached.user);
            setProducerMemberId(cached.producerMemberId);
            hydrateFromSnapshot(cached);
            setConnectionChannel(getActiveConnectionChannel());
            setAuthStatus("authenticated");
            setSyncStatus("error");
            setSyncError("网络连接暂不可达，已恢复上次内容，正在后台重连…");
            wsClientRef.current?.connect();
            scheduleSyncAutoRetry();
            return;
          }
          throw firstErr;
        }
      }

      if (!active) return;
      userRef.current = meRes.user;
      producerMemberIdRef.current = meRes.producerMemberId;
      setUser(meRes.user);
      setProducerMemberId(meRes.producerMemberId);
      setCurrentMemberId(meRes.memberId ?? meRes.producerMemberId);
      const cached = readWorkspaceSnapshot();
      if (cached && cached.user.id === meRes.user.id) {
        hydrateFromSnapshot(cached);
      }
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll(meRes.user).catch(() => undefined);
      void refreshOrgFeatureFlags();
      if (active && syncStatusRef.current === "error") {
        scheduleSyncAutoRetry();
      }
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    };

    void bootstrap().catch((err) => {
      if (!active) return;
      if (err instanceof ApiError && err.status === 401) {
        clearWorkspaceSnapshots();
        if (Boolean(getAppSessionToken()) && Boolean(getSavedLanProfile())) {
          setAppSessionToken(null);
          setAuthNotice("当前设备授权已失效或已在桌面端撤销，请重新配对授权。");
        }
      }
      setAuthStatus("unauthenticated");
    });
      return () => {
        active = false;
      };
    },
    [
      maybeWakeDesktopLocalServer,
      refreshAll,
      refreshLanDiscoveryStatus,
      refreshOnboarding,
      refreshOrgFeatureFlags,
      scheduleSyncAutoRetry,
      setSelectedProjectId,
    ],
  );

  const login = useCallback(
    async (password: string, username?: string) => {
      let res: {
        user: User;
        producerMemberId: string;
        memberId?: string;
        sessionToken?: string;
      };
      try {
        res = await api.login(password, username);
      } catch (err) {
        if (
          !(err instanceof ApiError) &&
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const wake = await wakeDesktopLocalServerDetailed(true);
          if (wake.ok) {
            res = await api.login(password, username);
          } else {
            const enriched = err instanceof Error ? err : new Error(String(err));
            Object.assign(enriched, {
              desktopServerError: wake.error ?? desktopServerErrorRef.current,
              desktopServerLogPath: wake.serverLogPath ?? desktopServerLogPathRef.current,
            });
            throw enriched;
          }
        } else {
          throw err;
        }
      }
      desktopServerErrorRef.current = null;
      setDesktopServerError(null);
      setAuthNotice(null);
      userRef.current = res.user;
      setUser(res.user);
      setProducerMemberId(res.producerMemberId);
      setCurrentMemberId(res.memberId ?? res.producerMemberId);
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll(res.user);
      void refreshOrgFeatureFlags();
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    },
    [
      refreshAll,
      refreshLanDiscoveryStatus,
      refreshOnboarding,
      refreshOrgFeatureFlags,
      setAuthStatus,
      wakeDesktopLocalServerDetailed,
    ],
  );

  const loginWithSessionToken = useCallback(
    async (params: {
      sessionToken: string;
      user: User;
      producerMemberId: string;
    }) => {
      setAppSessionToken(params.sessionToken);
      setAuthNotice(null);
      userRef.current = params.user;
      setUser(params.user);
      setProducerMemberId(params.producerMemberId);
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.disconnect();
      wsClientRef.current?.connect();
      await refreshAll(params.user).catch(() => undefined);
      void refreshOrgFeatureFlags();
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    },
    [refreshAll, refreshLanDiscoveryStatus, refreshOnboarding, refreshOrgFeatureFlags],
  );

  const switchConnectionChannel = useCallback(
    async (mode: "auto" | "lan" | "relay"): Promise<ConnectionResolution> => {
      setConnectionSwitching(true);
      try {
        let resolution: ConnectionResolution;
        if (mode === "relay") {
          const ok = activateRelayChannel();
          resolution = {
            channel: ok ? "relay" : getActiveConnectionChannel(),
            serverUrl: getActiveConnectionChannel() === "relay" ? "relay" : "",
            switched: ok,
            discoveredServers: [],
          };
        } else {
          resolution = await resolvePreferredConnection({
            timeoutMs: 1600,
            forceNativeScan: mode === "lan",
          });
        }
        setConnectionChannel(resolution.channel);
        if (authStatus === "authenticated") {
          wsClientRef.current?.disconnect();
          wsClientRef.current?.connect();
          await refreshAll().catch(() => undefined);
        }
        return resolution;
      } finally {
        setConnectionSwitching(false);
      }
    },
    [authStatus, refreshAll],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    clearWorkspaceSnapshots();
    clearScheduledRefreshes();
    hasConnectedOnceRef.current = false;
    wsClientRef.current?.disconnect();
    userRef.current = null;
    producerMemberIdRef.current = null;
    projectsRef.current = [];
    dispatchOverviewRef.current = { projects: [], pendingDecisions: [] };
    selectedProjectIdRef.current = "all";
    setUser(null);
    setProducerMemberId(null);
    setAuthStatus("unauthenticated");
    setSyncStatus("idle");
    setSyncError(null);
    setLastSyncedAt(null);
    setSelectedProjectId("all");
    setActiveTabState(isMobileLandingContext() ? "global_home" : "chat");
    clearNavigationBackTarget();
    setSelectedKnowledgePath(null);
    setSelectedTaskReportId(null);
    setSelectedCapabilityId(null);
    setKnowledgeMobilePane("list");
    setReportsMobilePane("list");
    setCapabilitiesMobilePane("list");
    historyCursorRef.current = 0;
    historyInitializedRef.current = false;
    expectedPopstateCursorsRef.current = [];
    try {
      window.localStorage.removeItem("gamestudio_active_tab");
    } catch {
      // ignore storage errors
    }
    setProjects([]);
    setDispatchOverview({ projects: [], pendingDecisions: [] });
    setInbox({ blockers: [], gates: [] });
    setDagByProject({});
    dagCacheKeysRef.current.clear();
    setChats([]);
    setRunners([]);
    setLocks({ locks: [], waitQueue: [] });
    setRunnerTokens([]);
    setSkills([]);
    setSkillsLoaded(false);
    setStudioPluginsLoaded(false);
    legacyMarkdownPluginsMigratedRef.current = false;
    setReportedSubviewSignals({});
    setSidebarSeenState({});
    setSidebarSeenLoadedUserId(null);
    setCompletionSeenState(createEmptyCompletionSeenState());
    setCompletionSeenLoadedUserId(null);
    setRoles([]);
    setMembers([]);
    setUsers([]);
    setWorkflowTemplates([]);
    setWorkflowRuns([]);
    setDiscussions([]);
    setDiscussionDeltasById({});
    setDiscussionVersionById({});
    setSelectedDiscussionId(null);
    setCreateProjectModalOpen(false);
    setAccountModalOpen(false);
    setOnboardingState(null);
    setOnboardingOpen(false);
    setLaunchWorkflowModalState({ open: false });
    setTranscriptDeltasByRun({});
    setTaskVersionById({});
    setSettledRunIds({});
    setSelectedChatTaskId(null);
    dispatchRightDock({ type: "close_all_tabs" });
    setSubscriptionUsage(null);
    setSubscriptionUsageError(null);
    setLanDiscoveryStatus(null);
    liveWorkerActivityByTicketRef.current = {};
    setLiveWorkerActivityByTicketId({});
    clearWorkerSessionFocus();
    prevLanPendingCountRef.current = null;
  }, [
    clearNavigationBackTarget,
    clearScheduledRefreshes,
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

  const navigateGovernance = useCallback((section: GovernanceSection) => {
    setGovernanceSection(section);
    setActiveTab("nodes");
  }, []);

  const openTaskChat = useCallback((taskId: string) => {
    setSelectedChatTaskId(taskId);
    setActiveTab("chats");
  }, []);

  const openTaskInspector = useCallback(
    (taskId: string) => {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      openRightDockPane({
        kind: "dag_task",
        singletonKey: `dag:${cleanId}`,
        payload: { taskId: cleanId },
      });
    },
    [openRightDockPane],
  );

  const openDiscussion = useCallback((discussionId: string) => {
    setSelectedDiscussionId(discussionId);
    setActiveTab("discussions");
  }, []);

  const openGameStudio = useCallback(
    (projectId: string, discussionId?: string) => {
      setSelectedProjectId(projectId);
      if (discussionId) {
        setSelectedDiscussionId(discussionId);
      }
      setActiveTab("studio");
      void refreshProjectDag(projectId).catch(() => undefined);
    },
    [refreshProjectDag],
  );

  const openExecutionDrawer = useCallback(
    (
      tab: ExecutionDrawerTab = "workers",
      jobId?: string | null,
      capsuleMessageId?: string | null,
      projectId?: string | null,
      scope?: ExecutionDrawerScope,
    ) => {
      const resolvedPid =
        projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      if (jobId || capsuleMessageId || tab !== "report") {
        setSelectedExecutionPlanId(null);
      }
      if (scope === "global_queue" && !jobId) {
        openRightDockPane({
          kind: "global_queue",
          singletonKey: "global_queue",
          payload: {},
        });
        return;
      }
      if (tab === "trace") {
        openRightDockPane({
          kind: "trace",
          payload: {
            projectId: resolvedPid,
            jobId: jobId ?? null,
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      if (tab === "workers") {
        if (jobId && jobId.trim()) {
          openRightDockPane({
            kind: "worker_session",
            payload: {
              projectId: resolvedPid,
              jobId: jobId.trim(),
            },
          });
          return;
        }
        openRightDockPane({
          kind: "project_overview",
          payload: {
            projectId: resolvedPid,
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      // tab === "report"
      if (jobId && jobId.trim()) {
        openRightDockPane({
          kind: "task_report",
          payload: {
            projectId: resolvedPid,
            taskId: jobId.trim(),
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      if (activeCapabilityRunRef.current) {
        openRightDockPane({
          kind: "capability_run",
          payload: { result: activeCapabilityRunRef.current },
        });
        return;
      }
      if (selectedExecutionPlanIdRef.current) {
        openRightDockPane({
          kind: "creative_plan",
          singletonKey: `plan:${selectedExecutionPlanIdRef.current}`,
          payload: {
            projectId: resolvedPid,
            planId: selectedExecutionPlanIdRef.current,
          },
        });
        return;
      }
      openRightDockPane({
        kind: "project_overview",
        payload: {
          projectId: resolvedPid,
          capsuleMessageId: capsuleMessageId ?? null,
        },
      });
    },
    [openRightDockPane],
  );

  const openReportFileDiff = useCallback(
    (taskId: string, filePath: string, projectId?: string | null) => {
      const cleanTaskId = taskId.trim();
      const cleanPath = filePath.trim();
      if (!cleanTaskId || !cleanPath) return;
      const resolvedPid =
        projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      openRightDockPane({
        kind: "file_diff",
        singletonKey: `diff:${cleanTaskId}`,
        payload: {
          projectId: resolvedPid,
          taskId: cleanTaskId,
          filePath: cleanPath,
        },
      });
    },
    [openRightDockPane],
  );

  const clearReportFileDiff = useCallback(() => {
    const cur = rightDockRef.current;
    const active = cur.tabs.find((t) => t.id === cur.activeTabId);
    if (!active || active.kind !== "file_diff") {
      return;
    }
    const p = active.payload as Record<string, unknown>;
    const taskId = typeof p.taskId === "string" ? p.taskId : "";
    const projectId = typeof p.projectId === "string" ? p.projectId : null;
    if (taskId) {
      openRightDockPane({
        kind: "task_report",
        singletonKey: `report:${taskId}`,
        payload: { projectId, taskId },
      });
      dispatchRightDock({ type: "close_tab", tabId: active.id });
    } else {
      dispatchRightDock({ type: "close_tab", tabId: active.id });
    }
  }, [openRightDockPane]);

  const toggleExecutionDrawer = useCallback(
    (
      _defaultTabWhenOpening?: ExecutionDrawerTab,
      defaultScope?: ExecutionDrawerScope,
    ) => {
      const resolvedPid =
        selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null);
      if (defaultScope === "global_queue") {
        toggleRightDock(
          {
            kind: "global_queue",
            singletonKey: "global_queue",
            payload: {},
          },
          { forceFallback: true },
        );
        return;
      }
      toggleRightDock({
        kind: "project_overview",
        payload: { projectId: resolvedPid },
      });
    },
    [toggleRightDock],
  );

  const closeExecutionDrawer = useCallback(() => {
    closeRightDock();
  }, [closeRightDock]);

  const openPluginDock = useCallback(
    (pluginId: string, payload?: Record<string, unknown> | null) => {
      openRightDockPane(
        resolveRightDockOpenInputForToolPlugin(
          defaultStudioToolPluginRegistry,
          pluginId,
          payload,
        ),
      );
    },
    [openRightDockPane],
  );

  const normalizeLinkSurface = (
    surface?: ExternalLinkSurface,
  ): PluginLinkSurface | undefined => {
    if (
      surface === "chat" ||
      surface === "report" ||
      surface === "wiki" ||
      surface === "composer"
    ) {
      return surface;
    }
    return undefined;
  };

  const canHandleExternalLink = useCallback(
    (url: string, surface?: ExternalLinkSurface): boolean =>
      resolveActiveLinkHandler(
        defaultStudioToolPluginRegistry,
        studioPlugins,
        url,
        normalizeLinkSurface(surface),
      ) !== null,
    [studioPlugins],
  );

  const openExternalLink = useCallback(
    (url: string, surface?: ExternalLinkSurface): boolean => {
      const matched = resolveActiveLinkHandler(
        defaultStudioToolPluginRegistry,
        studioPlugins,
        url,
        normalizeLinkSurface(surface),
      );
      if (!matched) return false;
      const openInput = matched.openInput;
      const nextPayload =
        openInput.kind === "browser"
          ? { ...(openInput.payload ?? {}), openInNewTab: true }
          : openInput.payload;
      openRightDockPane({
        ...openInput,
        payload: nextPayload,
        fromRightDock: rightDockRef.current.open,
      });
      return true;
    },
    [openRightDockPane, studioPlugins],
  );

  const closePluginDock = useCallback(() => {
    const cur = rightDockRef.current;
    const active = cur.tabs.find((t) => t.id === cur.activeTabId);
    if (
      active &&
      resolvePluginIdForRightDockTab(defaultStudioToolPluginRegistry, active) !== null
    ) {
      dispatchRightDock({ type: "close_tab", tabId: active.id });
      return;
    }
    closeRightDock();
  }, [closeRightDock]);

  const togglePluginDock = useCallback(
    (pluginId: string, payload?: Record<string, unknown> | null) => {
      const cur = rightDockRef.current;
      const active = cur.tabs.find((t) => t.id === cur.activeTabId);
      const activePluginId = active
        ? resolvePluginIdForRightDockTab(defaultStudioToolPluginRegistry, active)
        : null;
      if (cur.open && activePluginId === pluginId) {
        closeRightDock();
        return;
      }
      openPluginDock(pluginId, payload);
    },
    [closeRightDock, openPluginDock],
  );

  const togglePluginDockExpanded = useCallback(() => {
    toggleRightDockWide();
  }, [toggleRightDockWide]);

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
    [clearWorkerSessionFocus, recordNavigationBeforeJump, setActiveTabState],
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
      recordNavigationBeforeJump,
      scheduleRefreshDispatch,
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
    [clearWorkerSessionFocus, recordNavigationBeforeJump, setActiveTabState],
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
      recordNavigationBeforeJump,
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
  }, [authStatus, goBackNavigation, goForwardNavigation]);

  const clearTranscriptDeltas = useCallback(
    (runId: string, upToSeq?: number) => {
      setTranscriptDeltasByRun((prev) => {
        const existing = prev[runId];
        if (!existing) return prev;
        if (upToSeq === undefined) {
          const copy = { ...prev };
          delete copy[runId];
          return copy;
        }
        const remaining = existing.filter((entry) => entry.seq > upToSeq);
        if (remaining.length === existing.length) {
          return prev;
        }
        const copy = { ...prev };
        if (remaining.length === 0) {
          delete copy[runId];
        } else {
          copy[runId] = remaining;
        }
        return copy;
      });
    },
    [],
  );

  const clearDiscussionDeltas = useCallback((discussionId: string) => {
    setDiscussionDeltasById((prev) => {
      if (!(discussionId in prev)) return prev;
      const copy = { ...prev };
      delete copy[discussionId];
      return copy;
    });
  }, []);

  const reportProjectSubviewSignals = useCallback(
    (
      projectId: string,
      signals: Partial<Record<ProjectViewMode, SubviewChannelSignals>>,
    ) => {
      if (!projectId) {
        return;
      }
      setReportedSubviewSignals((prev) => {
        const existingProj = prev[projectId];
        let changed = false;
        let nextProj = existingProj;
        for (const [modeKey, channels] of Object.entries(signals)) {
          if (!channels) continue;
          const mode = toProjectSubviewKey(modeKey as ProjectViewMode);
          const existingMode = existingProj?.[mode];
          let modeChanged = false;
          for (const [ch, fp] of Object.entries(channels)) {
            if (existingMode?.[ch] !== fp) {
              modeChanged = true;
              break;
            }
          }
          if (!modeChanged) continue;
          if (!changed) {
            nextProj = { ...(existingProj ?? {}) };
            changed = true;
          }
          nextProj![mode] = {
            ...(existingMode ?? {}),
            ...channels,
          };
        }
        if (!changed || !nextProj) {
          return prev;
        }
        return {
          ...prev,
          [projectId]: nextProj,
        };
      });
    },
    [],
  );

  const overviewByProjectIdForUnread = useMemo(
    () =>
      new Map(dispatchOverview.projects.map((item) => [item.projectId, item])),
    [dispatchOverview.projects],
  );

  const currentSubviewSignals = useMemo(
    () =>
      buildProjectSubviewSignals({
        projects,
        overviewByProjectId: overviewByProjectIdForUnread,
        dagByProject,
        skills,
        skillsLoaded,
        knowledgeCountByProject,
        reportedSignalsByProject: reportedSubviewSignals,
      }),
    [
      projects,
      overviewByProjectIdForUnread,
      dagByProject,
      skills,
      skillsLoaded,
      knowledgeCountByProject,
      reportedSubviewSignals,
    ],
  );

  const activeSubviewTarget = useMemo<ActiveProjectSubviewTarget | null>(() => {
    if (authStatus !== "authenticated" || activeTab !== "chat") {
      return null;
    }
    const effectivePid =
      selectedProjectId !== "all"
        ? projects.find((p) => p.id === selectedProjectId)?.id ??
          projects[0]?.id ??
          null
        : projects[0]?.id ?? null;
    if (!effectivePid) {
      return null;
    }
    return {
      projectId: effectivePid,
      viewMode: toProjectSubviewKey(projectViewMode),
    };
  }, [authStatus, activeTab, selectedProjectId, projects, projectViewMode]);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user?.id) {
      return;
    }
    if (sidebarSeenLoadedUserId === user.id) {
      return;
    }
    const persisted = readSidebarSeenState(getSidebarSeenStorageKey(user.id));
    setSidebarSeenState(persisted);
    setSidebarSeenLoadedUserId(user.id);
  }, [authStatus, user?.id, sidebarSeenLoadedUserId]);

  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !user?.id ||
      sidebarSeenLoadedUserId !== user.id
    ) {
      return;
    }
    setSidebarSeenState((prev) => {
      const { nextSeen, changed } = reconcileSidebarSeenState(
        prev,
        currentSubviewSignals,
        activeSubviewTarget,
      );
      if (changed) {
        writeSidebarSeenState(getSidebarSeenStorageKey(user.id), nextSeen);
        return nextSeen;
      }
      return prev;
    });
  }, [
    authStatus,
    user?.id,
    sidebarSeenLoadedUserId,
    currentSubviewSignals,
    activeSubviewTarget,
  ]);

  const markProjectSubviewSeen = useCallback(
    (projectId: string, viewMode: ProjectViewMode) => {
      const uid = userRef.current?.id;
      setSidebarSeenState((prev) => {
        const next = computeMarkedProjectSubviewSeen(
          prev,
          currentSubviewSignals,
          projectId,
          toProjectSubviewKey(viewMode),
        );
        if (next !== prev && uid) {
          writeSidebarSeenState(getSidebarSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [currentSubviewSignals],
  );

  const isProjectSubviewUnread = useCallback(
    (projectId: string, viewMode: ProjectViewMode) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        sidebarSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkProjectSubviewUnread(
        sidebarSeenState,
        currentSubviewSignals,
        projectId,
        toProjectSubviewKey(viewMode),
        activeSubviewTarget,
      );
    },
    [
      authStatus,
      user?.id,
      sidebarSeenLoadedUserId,
      sidebarSeenState,
      currentSubviewSignals,
      activeSubviewTarget,
    ],
  );

  const currentOutcomeSignals = useMemo<ProjectOutcomeSignalsMap>(() => {
    const map: ProjectOutcomeSignalsMap = {};
    for (const item of dispatchOverview.projects) {
      map[item.projectId] = buildProjectOutcomeFingerprint(item);
    }
    if (dispatchOverview.globalThread) {
      map[GLOBAL_OUTCOME_KEY] = buildGlobalOutcomeFingerprint(
        dispatchOverview.globalThread,
      );
    }
    return map;
  }, [dispatchOverview.projects, dispatchOverview.globalThread]);

  const activeCompletionTarget = useMemo<ActiveCompletionViewTarget>(() => {
    if (authStatus !== "authenticated") {
      return null;
    }
    if (activeTab === "global_chat") {
      return { scope: "global_chat" };
    }
    if (activeSubviewTarget) {
      return {
        scope: "project",
        projectId: activeSubviewTarget.projectId,
        viewMode: activeSubviewTarget.viewMode,
      };
    }
    return null;
  }, [authStatus, activeTab, activeSubviewTarget]);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user?.id) {
      return;
    }
    if (completionSeenLoadedUserId === user.id) {
      return;
    }
    const persisted = readCompletionSeenState(
      getCompletionSeenStorageKey(user.id),
    );
    setCompletionSeenState(persisted);
    setCompletionSeenLoadedUserId(user.id);
  }, [authStatus, user?.id, completionSeenLoadedUserId]);

  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !user?.id ||
      completionSeenLoadedUserId !== user.id
    ) {
      return;
    }
    setCompletionSeenState((prev) => {
      const { nextSeen, changed } = reconcileCompletionSeenState(
        prev,
        currentOutcomeSignals,
        activeCompletionTarget,
      );
      if (changed) {
        writeCompletionSeenState(getCompletionSeenStorageKey(user.id), nextSeen);
        return nextSeen;
      }
      return prev;
    });
  }, [
    authStatus,
    user?.id,
    completionSeenLoadedUserId,
    currentOutcomeSignals,
    activeCompletionTarget,
  ]);

  const markProjectOutcomeSeen = useCallback(
    (projectId: string) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const next = computeMarkedProjectOutcomeSeen(
          prev,
          currentOutcomeSignals,
          projectId,
        );
        if (next !== prev && uid) {
          writeCompletionSeenState(getCompletionSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [currentOutcomeSignals],
  );

  const markGlobalOutcomeSeen = useCallback(() => {
    markProjectOutcomeSeen(GLOBAL_OUTCOME_KEY);
  }, [markProjectOutcomeSeen]);

  markOutcomeKeySeenRef.current = markProjectOutcomeSeen;

  const isProjectOutcomeUnread = useCallback(
    (projectId: string) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        completionSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkProjectOutcomeUnread(
        completionSeenState,
        currentOutcomeSignals,
        projectId,
        activeCompletionTarget,
      );
    },
    [
      authStatus,
      user?.id,
      completionSeenLoadedUserId,
      completionSeenState,
      currentOutcomeSignals,
      activeCompletionTarget,
    ],
  );

  const isGlobalOutcomeUnread = useMemo(
    () => isProjectOutcomeUnread(GLOBAL_OUTCOME_KEY),
    [isProjectOutcomeUnread],
  );

  const reportCompletedJobsSnapshot = useCallback(
    (
      projectId: string,
      jobs: ReadonlyArray<CompletedJobRef>,
      viewedJobId: string | null = null,
    ) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const { nextSeen, changed } = reconcileCompletedJobsSeenState(
          prev,
          projectId,
          jobs,
          viewedJobId,
        );
        if (changed) {
          if (uid) {
            writeCompletionSeenState(getCompletionSeenStorageKey(uid), nextSeen);
          }
          return nextSeen;
        }
        return prev;
      });
    },
    [],
  );

  const isCompletedJobUnread = useCallback(
    (projectId: string, job: CompletedJobRef) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        completionSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkCompletedJobUnread(completionSeenState, projectId, job);
    },
    [authStatus, user?.id, completionSeenLoadedUserId, completionSeenState],
  );

  const markCompletedJobSeen = useCallback(
    (projectId: string, job: CompletedJobRef) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const next = computeMarkedCompletedJobSeen(prev, projectId, job);
        if (next !== prev && uid) {
          writeCompletionSeenState(getCompletionSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [],
  );

  const subscribeWorkerStream = useCallback(
    (
      ticketId: string,
      listener: (ev: {
        projectId: string;
        ticketId: string;
        assignmentId?: string | null;
        entry: WorkerStreamEntry;
        liveActivity?: WorkerLiveActivityProtocol | null;
        ts: number;
      }) => void,
    ) => {
      const map = workerStreamListenersRef.current;
      let set = map.get(ticketId);
      if (!set) {
        set = new Set();
        map.set(ticketId, set);
      }
      set.add(listener);
      return () => {
        const current = map.get(ticketId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          map.delete(ticketId);
        }
      };
    },
    [],
  );

  const value = useMemo<StudioContextValue>(
    () => ({
      authStatus,
      user,
      setUser,
      can,
      producerMemberId,
      currentMemberId,
      orgFeatureFlags,
      workItemsVersionByProject,
      orgMembersVersionByProject,
      orgMessagesVersionByProject,
      orgTurnsVersionByProject,
      orgInboxVersion,
      unreadOrgMentions,
      bumpWorkItemsVersion,
      bumpOrgMembersVersion,
      bumpOrgMessagesVersion,
      refreshOrgFeatureFlags,
      wsStatus,
      theme,
      toggleTheme,
      studioThemeId,
      studioTheme,
      setStudioTheme,
      resetStudioTheme,
      palette,
      setPalette,
      resetPalette,
      typography,
      setTypography,
      resetTypography,
      notificationsEnabled,
      setNotificationsEnabled,
      sendShortcut,
      setSendShortcut,
      rightPanelWidth,
      setRightPanelWidth,
      resetRightPanelWidth,
      leftSidebarWidth,
      setLeftSidebarWidth,
      resetLeftSidebarWidth,
      leftSidebarCollapsed,
      setLeftSidebarCollapsed,
      effectiveLeftSidebarWidth,
      effectiveRightPanelWidth,
      leftSidebarMaxAllowed: effectivePanelLayout.leftMaxAllowed,
      rightPanelMaxAllowed: effectivePanelLayout.rightMaxAllowed,
      spatialLayout,
      resolvedSpatialLayout,
      col1Mode,
      col1DefaultMode,
      setCol1DefaultMode,
      col1UserPrefExpanded: spatialLayoutBase.col1UserPrefExpanded,
      setCol1Expanded,
      toggleCol1Mode,
      col2Open,
      col2UserPrefOpen: spatialLayoutBase.col2UserPrefOpen,
      setCol2Open,
      toggleCol2Open,
      effectiveCol1Width,
      effectiveCol2Width,
      col2MaxAllowed,
      setCol2Width: setLeftSidebarWidth,
      resetCol2Width: resetLeftSidebarWidth,
      activeTab,
      setActiveTab,
      governanceSection,
      setGovernanceSection,
      navigateGovernance,
      selectedProjectId,
      setSelectedProjectId,
      projects,
      inbox,
      dagByProject,
      chats,
      runners,
      locks,
      runnerTokens,
      skills,
      roles,
      members,
      users,
      workflowTemplates,
      workflowRuns,
      discussions,
      discussionDeltasById,
      discussionVersionById,
      selectedDiscussionId,
      setSelectedDiscussionId,
      createProjectModalOpen,
      setCreateProjectModalOpen,
      createProjectModalTab,
      setCreateProjectModalTab,
      openCreateProjectModal,
      accountModalOpen,
      setAccountModalOpen,
      onboardingState,
      onboardingOpen,
      setOnboardingOpen,
      refreshOnboarding,
      updateOnboarding,
      reopenOnboarding,
      launchWorkflowModalState,
      setLaunchWorkflowModalState,
      transcriptDeltasByRun,
      selectedChatTaskId,
      setSelectedChatTaskId,
      activeInspectorTaskId,
      setActiveInspectorTaskId,
      taskDetailsVersion,
      taskVersionById,
      settledRunIds,
      loadingData,
      syncStatus,
      syncError,
      lastSyncedAt,
      retrySyncNow,
      serverRestartState,
      healthz,
      refreshHealthz,
      triggerServerRestart,
      triggerSelfRebuildAndRestart,
      triggerClientUiReload,
      login,
      loginWithSessionToken,
      logout,
      authNotice,
      clearAuthNotice,
      desktopServerStatusNotice,
      desktopServerError,
      desktopServerLogPath,
      desktopLaunchLogPath,
      desktopStaleServer,
      desktopServerCorsBlocked,
      localServerRecoveredSeq,
      retryDesktopLocalServer,
      stopStaleDesktopServerAndRetry,
      connectionChannel,
      connectionSwitching,
      switchConnectionChannel,
      lanDiscoveryStatus,
      pendingLanPairings: lanDiscoveryStatus?.pendingRequests ?? [],
      refreshLanDiscoveryStatus,
      approveLanPairing,
      rejectLanPairing,
      revokePairedDevice,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      refreshWorkflows,
      refreshDiscussions,
      refreshUsers,
      openTaskChat,
      openTaskInspector,
      openDiscussion,
      openGameStudio,
      runtimeStatus,
      studioSettings,
      setStudioSettingsSnapshot: applyStudioSettingsIfChanged,
      studioPlugins,
      refreshStudioPlugins,
      setStudioPluginsSnapshot,
      subscriptionUsage,
      subscriptionUsageLoading,
      subscriptionUsageError,
      refreshSubscriptionUsage,
      setSubscriptionUsageSnapshot,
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
      dispatchOverview,
      dispatchVersionByProject,
      globalBoardVersion,
      globalDispatchVersion,
      bumpGlobalDispatchVersion,
      pendingGlobalMentionProjectIds,
      setPendingGlobalMentionProjectIds,
      openGlobalChatWithProjects,
      queuedChatQuotesByProject,
      stageQuoteToProjectChat,
      consumeQueuedProjectChatQuotes,
      queuedGlobalChatQuotes,
      stageQuoteToGlobalChat,
      consumeQueuedGlobalChatQuotes,
      rightDockOpen: rightDock.open,
      rightDockTabs: rightDock.tabs,
      activeRightDockTabId: rightDock.activeTabId,
      activeRightDockTab,
      rightDockWide: rightDock.wide,
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeAllRightDockTabs,
      openRightDock,
      closeRightDock,
      toggleRightDock,
      setRightDockWide,
      toggleRightDockWide,
      popRightDockEscape,
      reconcileRightDockProjectScope,
      switchProjectPreservingView,
      updateRightDockTab,
      executionDrawerOpen,
      executionDrawerTab,
      selectedExecutionJobId,
      selectedExecutionCapsuleId,
      selectedExecutionProjectId,
      executionDrawerScope,
      selectedExecutionDiffFilePath,
      openExecutionDrawer,
      openReportFileDiff,
      clearReportFileDiff,
      toggleExecutionDrawer,
      closeExecutionDrawer,
      activePluginDock,
      openPluginDock,
      closePluginDock,
      togglePluginDock,
      togglePluginDockExpanded,
      activeCapabilityRun,
      setActiveCapabilityRun,
      projectViewMode,
      setProjectViewMode,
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
      selectedExecutionPlanId,
      setSelectedExecutionPlanId,
      creativeReportsNavNonce,
      openCreativeReport,
      reportsMobilePane,
      setReportsMobilePane,
      reportsNavNonce,
      openTaskReport,
      pendingWorkRouteTarget,
      clearPendingWorkRouteTarget,
      selectedCapabilityId,
      setSelectedCapabilityId,
      capabilitiesMobilePane,
      setCapabilitiesMobilePane,
      capabilitiesNavNonce,
      enterMobileSubPane,
      exitMobileSubPane,
      openProjectView,
      knowledgeCountByProject,
      setProjectKnowledgeCount,
      reportProjectSubviewSignals,
      isProjectSubviewUnread,
      markProjectSubviewSeen,
      isProjectOutcomeUnread,
      isGlobalOutcomeUnread,
      markProjectOutcomeSeen,
      markGlobalOutcomeSeen,
      reportCompletedJobsSnapshot,
      isCompletedJobUnread,
      markCompletedJobSeen,
      bumpProjectDispatchVersion: bumpDispatchVersion,
      markDecisionResolved,
      refreshRuntimeAndDispatch,
      openProjectChat,
      clearTranscriptDeltas,
      clearDiscussionDeltas,
      liveWorkerActivityByTicketId,
      focusedWorkerSessionJobId,
      focusedWorkerSessionProjectId,
      workerSessionReturnView,
      activeWorkerSessionHeader,
      setActiveWorkerSessionHeader,
      openWorkerLiveSession,
      closeWorkerLiveSession,
      subscribeWorkerStream,
    }),
    [
      authStatus,
      user,
      can,
      producerMemberId,
      currentMemberId,
      orgFeatureFlags,
      workItemsVersionByProject,
      orgMembersVersionByProject,
      orgMessagesVersionByProject,
      orgTurnsVersionByProject,
      orgInboxVersion,
      unreadOrgMentions,
      bumpWorkItemsVersion,
      bumpOrgMembersVersion,
      bumpOrgMessagesVersion,
      refreshOrgFeatureFlags,
      wsStatus,
      theme,
      toggleTheme,
      studioThemeId,
      studioTheme,
      setStudioTheme,
      resetStudioTheme,
      palette,
      setPalette,
      resetPalette,
      typography,
      setTypography,
      resetTypography,
      notificationsEnabled,
      setNotificationsEnabled,
      sendShortcut,
      setSendShortcut,
      rightPanelWidth,
      setRightPanelWidth,
      resetRightPanelWidth,
      leftSidebarWidth,
      setLeftSidebarWidth,
      resetLeftSidebarWidth,
      leftSidebarCollapsed,
      effectiveLeftSidebarWidth,
      effectiveRightPanelWidth,
      effectivePanelLayout,
      spatialLayout,
      resolvedSpatialLayout,
      col1Mode,
      col1DefaultMode,
      setCol1DefaultMode,
      spatialLayoutBase.col1UserPrefExpanded,
      setCol1Expanded,
      toggleCol1Mode,
      col2Open,
      spatialLayoutBase.col2UserPrefOpen,
      setCol2Open,
      toggleCol2Open,
      effectiveCol1Width,
      effectiveCol2Width,
      col2MaxAllowed,
      setLeftSidebarCollapsed,
      activeTab,
      governanceSection,
      navigateGovernance,
      selectedProjectId,
      setSelectedProjectId,
      projects,
      inbox,
      dagByProject,
      chats,
      runners,
      locks,
      runnerTokens,
      skills,
      roles,
      members,
      users,
      workflowTemplates,
      workflowRuns,
      discussions,
      discussionDeltasById,
      discussionVersionById,
      selectedDiscussionId,
      createProjectModalOpen,
      createProjectModalTab,
      openCreateProjectModal,
      accountModalOpen,
      onboardingState,
      onboardingOpen,
      refreshOnboarding,
      updateOnboarding,
      reopenOnboarding,
      launchWorkflowModalState,
      transcriptDeltasByRun,
      selectedChatTaskId,
      activeInspectorTaskId,
      taskDetailsVersion,
      taskVersionById,
      settledRunIds,
      loadingData,
      syncStatus,
      syncError,
      lastSyncedAt,
      retrySyncNow,
      serverRestartState,
      healthz,
      refreshHealthz,
      triggerServerRestart,
      triggerSelfRebuildAndRestart,
      triggerClientUiReload,
      login,
      loginWithSessionToken,
      logout,
      authNotice,
      clearAuthNotice,
      desktopServerStatusNotice,
      desktopServerError,
      desktopServerLogPath,
      desktopLaunchLogPath,
      desktopStaleServer,
      desktopServerCorsBlocked,
      localServerRecoveredSeq,
      retryDesktopLocalServer,
      stopStaleDesktopServerAndRetry,
      connectionChannel,
      connectionSwitching,
      switchConnectionChannel,
      lanDiscoveryStatus,
      refreshLanDiscoveryStatus,
      approveLanPairing,
      rejectLanPairing,
      revokePairedDevice,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      refreshWorkflows,
      refreshDiscussions,
      refreshUsers,
      openTaskChat,
      openTaskInspector,
      openDiscussion,
      openGameStudio,
      runtimeStatus,
      studioSettings,
      applyStudioSettingsIfChanged,
      studioPlugins,
      refreshStudioPlugins,
      setStudioPluginsSnapshot,
      subscriptionUsage,
      subscriptionUsageLoading,
      subscriptionUsageError,
      refreshSubscriptionUsage,
      setSubscriptionUsageSnapshot,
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
      dispatchOverview,
      dispatchVersionByProject,
      globalBoardVersion,
      globalDispatchVersion,
      bumpGlobalDispatchVersion,
      pendingGlobalMentionProjectIds,
      queuedChatQuotesByProject,
      stageQuoteToProjectChat,
      consumeQueuedProjectChatQuotes,
      queuedGlobalChatQuotes,
      stageQuoteToGlobalChat,
      consumeQueuedGlobalChatQuotes,
      rightDock,
      activeRightDockTab,
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeAllRightDockTabs,
      openRightDock,
      closeRightDock,
      toggleRightDock,
      setRightDockWide,
      toggleRightDockWide,
      popRightDockEscape,
      reconcileRightDockProjectScope,
      switchProjectPreservingView,
      updateRightDockTab,
      executionDrawerOpen,
      setActiveInspectorTaskId,
      executionDrawerTab,
      selectedExecutionJobId,
      selectedExecutionCapsuleId,
      selectedExecutionProjectId,
      executionDrawerScope,
      selectedExecutionDiffFilePath,
      openExecutionDrawer,
      openReportFileDiff,
      clearReportFileDiff,
      toggleExecutionDrawer,
      closeExecutionDrawer,
      activePluginDock,
      openPluginDock,
      closePluginDock,
      togglePluginDock,
      togglePluginDockExpanded,
      openGlobalChatWithProjects,
      activeCapabilityRun,
      projectViewMode,
      setProjectViewMode,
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
      selectedExecutionPlanId,
      setSelectedExecutionPlanId,
      creativeReportsNavNonce,
      openCreativeReport,
      reportsMobilePane,
      setReportsMobilePane,
      reportsNavNonce,
      openTaskReport,
      pendingWorkRouteTarget,
      clearPendingWorkRouteTarget,
      selectedCapabilityId,
      setSelectedCapabilityId,
      capabilitiesMobilePane,
      setCapabilitiesMobilePane,
      capabilitiesNavNonce,
      enterMobileSubPane,
      exitMobileSubPane,
      openProjectView,
      knowledgeCountByProject,
      setProjectKnowledgeCount,
      reportProjectSubviewSignals,
      isProjectSubviewUnread,
      markProjectSubviewSeen,
      isProjectOutcomeUnread,
      isGlobalOutcomeUnread,
      markProjectOutcomeSeen,
      markGlobalOutcomeSeen,
      reportCompletedJobsSnapshot,
      isCompletedJobUnread,
      markCompletedJobSeen,
      bumpDispatchVersion,
      markDecisionResolved,
      refreshRuntimeAndDispatch,
      openProjectChat,
      clearTranscriptDeltas,
      clearDiscussionDeltas,
      liveWorkerActivityByTicketId,
      focusedWorkerSessionJobId,
      focusedWorkerSessionProjectId,
      workerSessionReturnView,
      activeWorkerSessionHeader,
      openWorkerLiveSession,
      closeWorkerLiveSession,
      subscribeWorkerStream,
    ],
  );

  const rightDockActionsValue = useMemo<RightDockActionsContextValue>(
    () => ({
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeRightDock,
      canHandleExternalLink,
      openExternalLink,
    }),
    [
      activateRightDockTab,
      canHandleExternalLink,
      closeRightDock,
      closeRightDockTab,
      openExternalLink,
      openRightDockPane,
    ],
  );

  return (
    <StudioContext.Provider value={value}>
      <RightDockActionsContext.Provider value={rightDockActionsValue}>
        {children}
      </RightDockActionsContext.Provider>
    </StudioContext.Provider>
  );
}

export function useOptionalStudio(): StudioContextValue | null {
  return useContext(StudioContext);
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error("useStudio must be used inside StudioProvider");
  }
  return ctx;
}
