import {
  USER_PERMISSION_PRESETS,
  type BotReplyPolicy,
  type BotTurnDeltaEvent,
  type BotTurnOutcome,
  type CapabilityRunResult,
  type ChatQuote,
  type Discussion,
  type ExecutionTelemetry,
  type Member,
  type ModelDegradationNotice,
  type OnboardingState,
  type PatchOnboardingBody,
  type Project,
  type RoleProfile,
  type Runner,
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
import type {
  BlockerInboxItem,
  DispatchMessage,
  DispatchOverview,
  GateInboxItem,
  GlobalChatItem,
  HealthzStatus,
  LanDiscoveryStatusResponse,
  LanPairingRequestPublic,
  LockSnapshot,
  ProjectDispatchThread,
  RunnerTokenInfo,
  RuntimeStatus,
  StudioSettings,
  SubscriptionUsageSummary,
} from "../api";
import type { StudioThemeId, StudioThemePreset } from "../themes";
import type { StudioTypographySettings } from "../typography";
import type { SettingsSection } from "../settings-catalog";
import type { DesktopStaleServerInfo } from "../runtime";
import type { ServerRestartBannerState } from "../server-restart";
import type { ConnectionChannel, ConnectionResolution } from "../lan-discovery";
import type {
  ExecutionDrawerScope,
  ExecutionDrawerTab,
} from "../execution-drawer-state";
import type {
  OpenRightDockPaneInput,
  RightDockTab,
} from "../right-dock";
import type {
  ProjectSubviewKey,
  SubviewChannelSignals,
} from "../sidebar-unread";
import type { WsConnectionStatus } from "../ws";
import type { CompletedJobRef } from "../status-signals";
import type {
  Col1Mode,
  ResolvedSpatialLayoutV5,
  SpatialLayoutStateV5,
} from "../spatial-layout-v5";

export type NavigationTrigger = "peer" | "drill";
export type MobileSubPane = "list" | "reader";

export type WorkDetailTargetSubTabCompat =
  | "overview"
  | "detail"
  | "plan"
  | "execution"
  | "report"
  | "diff"
  | "trace";

export type StandaloneWorkViewCompat = "rollup" | "creative_plan" | null;

export interface PendingWorkRouteTarget {
  nonce: number;
  projectId: string;
  workItemId?: string | null;
  subTab?: WorkDetailTargetSubTabCompat | null;
  standaloneReportId?: string | null;
  standaloneWorkView?: StandaloneWorkViewCompat;
  creativePlanId?: string | null;
}

export interface PendingCommRouteTarget {
  nonce: number;
  projectId: string;
  threadId: string;
  messageId?: string | null;
  ownerMemberId?: string | null;
}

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

export function toProjectSubviewKey(mode: ProjectViewMode): ProjectSubviewKey {
  if (mode === "overview") return "board";
  if (mode === "comm") return "chat";
  return mode;
}

export type StudioTheme = "light" | "dark";
export type SendShortcutMode = "enter" | "mod_enter";
export type GovernanceSection = "runners" | "projects" | "skills" | "roles";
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

export interface LiveWorkerActivitySnapshot {
  projectId: string;
  ticketId: string;
  activity: WorkerLiveActivityProtocol;
  latestSnippet: string | null;
  updatedAt: number;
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
  itemId?: string | null;
  workItemNumber?: number | null;
  workItemTitle?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: string | null;
  actionsRef: { current: ActiveWorkerSessionHeaderActions };
}

/** @deprecated Legacy feature-flag shape preserved for out-of-boundary callers. */
export interface OrgFeatureFlagsCompat {
  org_member_templates_v1: boolean;
  org_work_items_board_v1: boolean;
  org_gantt_view_v1: boolean;
  org_memory_freshness_v1?: boolean;
  org_multi_bot_v1?: boolean;
  org_cross_project_v1?: boolean;
}

export const DEFAULT_ORG_FEATURE_FLAGS: OrgFeatureFlagsCompat = Object.freeze({
  org_member_templates_v1: true,
  org_work_items_board_v1: true,
  org_gantt_view_v1: true,
  org_memory_freshness_v1: true,
  org_multi_bot_v1: true,
  org_cross_project_v1: true,
});

export const EMPTY_DISCUSSIONS: Discussion[] = Object.freeze(
  [],
) as unknown as Discussion[];
export const EMPTY_DISCUSSION_DELTAS: Record<string, DiscussionDeltaEntry[]> =
  Object.freeze({});
export const EMPTY_DISCUSSION_VERSIONS: Record<string, number> = Object.freeze(
  {},
);

export function checkUserPermission(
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

export function summarizeStreamEntrySnippet(entry: WorkerStreamEntry): string | null {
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

export interface LocalDesktopBootState {
  status: "idle" | "connecting" | "unreachable";
  message?: string;
  code?: string;
}

export interface StudioAuthSlice {
  authStatus: AuthStatus;
  user: User | null;
  setUser: (user: User | null) => void;
  can: (permission: UserPermission, projectId?: string) => boolean;
  producerMemberId: string | null;
  currentMemberId: string | null;
  login: (password: string, username?: string) => Promise<void>;
  loginWithSessionToken: (params: {
    sessionToken: string;
    user: User;
    producerMemberId: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  authNotice: string | null;
  clearAuthNotice: () => void;
  isLocalDesktopAutoSession: boolean;
  localDesktopBootState: LocalDesktopBootState;
  enterRemoteServerSwitchMode: () => void;
  returnToLocalWorkbench: () => Promise<void>;
  retryLocalDesktopBootstrap: () => Promise<void>;
}

export interface ActiveBotTurnSnapshot {
  projectId: string;
  memberId: string;
  turnId: string;
  threadId: string;
  status: "queued" | "running";
  triggerMessageId: string | null;
  startedAt: number;
}

export type BotTurnStreamEvent = BotTurnDeltaEvent;

export interface LatestBotTurnOutcome {
  projectId: string;
  memberId: string;
  turnId: string;
  status: string;
  threadId: string | null;
  triggerMessageId: string | null;
  missionId: string | null;
  outcome: BotTurnOutcome | null;
  replyPolicy: BotReplyPolicy | null;
  heldReason: string | null;
  reasonSummary: string | null;
  errorSummary: string | null;
  degradedFrom: ModelDegradationNotice | null;
  ts: number;
}

export interface StudioConnectionSlice {
  wsStatus: WsConnectionStatus;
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
  liveWorkerActivityByTicketId: Record<string, LiveWorkerActivitySnapshot>;
  executionTelemetryByTicketId?: Record<string, ExecutionTelemetry>;
  latestTurnOutcomeByThreadId?: Record<string, LatestBotTurnOutcome>;
  activeBotTurnsByThreadId?: Record<string, ActiveBotTurnSnapshot>;
  activeBotTurnQueueByThreadId?: Record<string, ReadonlyArray<ActiveBotTurnSnapshot>>;
  subscribeBotTurnStream?: (
    threadId: string,
    listener: (ev: BotTurnStreamEvent) => void,
  ) => () => void;
  subscribeWorkerStream: (
    ticketId: string,
    listener: (ev: {
      projectId: string;
      ticketId: string;
      assignmentId?: string | null;
      entry: WorkerStreamEntry;
      liveActivity?: WorkerLiveActivityProtocol | null;
      telemetry?: ExecutionTelemetry | null;
      ts: number;
    }) => void,
  ) => () => void;
}

export interface StudioThemeLayoutSlice {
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
}

export interface NavigationLocationSummary {
  id: string;
  activeTab: StudioTab;
  projectId: "all" | string;
  projectViewMode: ProjectViewMode;
  focusedWorkerSessionJobId?: string | null;
  workerSessionReturnView?: ProjectViewMode | null;
  selectedKnowledgePath?: string | null;
  knowledgeMobilePane?: MobileSubPane;
  selectedTaskReportId?: string | null;
  reportsMobilePane?: MobileSubPane;
  selectedCapabilityId?: string | null;
  capabilitiesMobilePane?: MobileSubPane;
  settingsSection?: SettingsSection;
  governanceSection?: string;
  trigger: NavigationTrigger;
  label: string;
}

export interface StudioNavigationSlice {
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
  projectViewMode: ProjectViewMode;
  setProjectViewMode: (mode: ProjectViewMode) => void;
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  settingsAnchorId: string | null;
  clearSettingsAnchorId: () => void;
  openSettings: (section?: SettingsSection, anchorId?: string | null) => void;
  navigationBackTarget: NavigationLocationSummary | null;
  anyNavigationBackTarget: NavigationLocationSummary | null;
  canGoBackNavigation: boolean;
  canGoForwardNavigation: boolean;
  goBackNavigation: (options?: { fromPopstate?: boolean }) => void;
  goForwardNavigation: (options?: { fromPopstate?: boolean }) => void;
  clearNavigationBackTarget: () => void;
  createProjectModalOpen: boolean;
  setCreateProjectModalOpen: (open: boolean) => void;
  createProjectModalTab: "idea" | "import";
  setCreateProjectModalTab: (tab: "idea" | "import") => void;
  openCreateProjectModal: (initialTab?: "idea" | "import") => void;
  accountModalOpen: boolean;
  setAccountModalOpen: (open: boolean) => void;
  launchWorkflowModalState: LaunchWorkflowModalState;
  setLaunchWorkflowModalState: (state: LaunchWorkflowModalState) => void;
  selectedChatTaskId: string | null;
  setSelectedChatTaskId: (taskId: string | null) => void;
  openTaskChat: (taskId: string) => void;
  openGameStudio: (projectId: string, discussionId?: string) => void;
  openGlobalChatWithProjects: (projectIds: string[]) => void;
  pendingGlobalMentionProjectIds: string[];
  setPendingGlobalMentionProjectIds: (ids: string[]) => void;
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
      report?: { workItemId?: string | null } | null;
    },
  ) => void;
  pendingWorkRouteTarget: PendingWorkRouteTarget | null;
  clearPendingWorkRouteTarget: (nonce?: number) => void;
  pendingCommRouteTarget?: PendingCommRouteTarget | null;
  clearPendingCommRouteTarget?: (nonce?: number) => void;
  openOriginThread?: (
    projectId: string,
    threadId: string,
    options?: {
      messageId?: string | null;
      ownerMemberId?: string | null;
      navigationMode?: NavigationTrigger;
    },
  ) => void;
  openWorkItem?: (
    projectId: string,
    itemId: string,
    options?: {
      subTab?: WorkDetailTargetSubTabCompat;
      navigationMode?: NavigationTrigger;
    },
  ) => void;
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
  switchProjectPreservingView: (
    projectId: string,
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
  openProjectChat: (
    projectId: string,
    options?: { navigationMode?: NavigationTrigger },
  ) => void;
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
}

export interface StudioDataCachesSlice {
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
  onboardingState: OnboardingState | null;
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  refreshOnboarding: () => Promise<OnboardingState | null>;
  updateOnboarding: (patch: PatchOnboardingBody) => Promise<OnboardingState | null>;
  reopenOnboarding: () => Promise<void>;
  transcriptDeltasByRun: Record<string, TranscriptDeltaEntry[]>;
  settledRunIds: Record<string, boolean>;
  loadingData: boolean;
  unreadOrgMentions: number;
  bumpWorkItemsVersion: (projectId: string) => void;
  bumpOrgMembersVersion: (projectId: string) => void;
  bumpOrgMessagesVersion: (projectId: string) => void;
  bumpProjectDispatchVersion: (projectId: string) => void;
  bumpGlobalDispatchVersion: () => void;
  refreshAll: () => Promise<void>;
  refreshInbox: () => Promise<void>;
  refreshProjectDag: (projectId: string) => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshNodesAndLocks: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  refreshWorkflows: () => Promise<void>;
  refreshUsers: () => Promise<void>;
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
  dispatchOverview: DispatchOverview;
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
  markDecisionResolved: (
    projectId: string,
    messageId: string,
    updatedMessage?: DispatchMessage | null,
    updatedThread?: ProjectDispatchThread | null,
  ) => void;
  refreshRuntimeAndDispatch: (options?: {
    forceRefreshRuntime?: boolean;
  }) => Promise<void>;
  clearTranscriptDeltas: (runId: string, upToSeq?: number) => void;
}

export interface StudioRightDockSlice {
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
  updateRightDockTab: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
  activeInspectorTaskId: string | null;
  setActiveInspectorTaskId: (taskId: string | null) => void;
  openTaskInspector: (taskId: string) => void;
  selectedExecutionPlanId: string | null;
  setSelectedExecutionPlanId: (planId: string | null) => void;
  activeCapabilityRun: CapabilityRunResult | null;
  setActiveCapabilityRun: (run: CapabilityRunResult | null) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  executionDrawerOpen: boolean;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  executionDrawerTab: ExecutionDrawerTab;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  selectedExecutionJobId: string | null;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  selectedExecutionCapsuleId: string | null;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  selectedExecutionProjectId: string | null;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  executionDrawerScope: ExecutionDrawerScope;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  selectedExecutionDiffFilePath: string | null;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  openExecutionDrawer: (
    tab?: ExecutionDrawerTab,
    jobId?: string | null,
    capsuleMessageId?: string | null,
    projectId?: string | null,
    scope?: ExecutionDrawerScope,
  ) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  openReportFileDiff: (
    taskId: string,
    filePath: string,
    projectId?: string | null,
  ) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  clearReportFileDiff: () => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  toggleExecutionDrawer: (
    tab?: ExecutionDrawerTab,
    defaultScope?: ExecutionDrawerScope,
  ) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  closeExecutionDrawer: () => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  activePluginDock: {
    pluginId: string;
    expanded: boolean;
    payload: Record<string, unknown> | null;
  } | null;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  openPluginDock: (
    pluginId: string,
    payload?: Record<string, unknown> | null,
  ) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  closePluginDock: () => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  togglePluginDock: (
    pluginId: string,
    payload?: Record<string, unknown> | null,
  ) => void;
  /** @deprecated Legacy alias forwarded to RightDock for out-of-boundary callers. */
  togglePluginDockExpanded: () => void;
}

export interface StudioContextValue
  extends StudioAuthSlice,
    StudioConnectionSlice,
    StudioThemeLayoutSlice,
    StudioNavigationSlice,
    StudioDataCachesSlice,
    StudioRightDockSlice {
  /** @deprecated Static true defaults for out-of-boundary callers; network fetch removed. */
  orgFeatureFlags: OrgFeatureFlagsCompat;
  /** @deprecated No-op retained for out-of-boundary callers; network fetch removed. */
  refreshOrgFeatureFlags: () => Promise<void>;
  workItemsVersionByProject: Record<string, number>;
  orgMembersVersionByProject: Record<string, number>;
  orgMessagesVersionByProject: Record<string, number>;
  orgTurnsVersionByProject: Record<string, number>;
  orgInboxVersion: number;
  dispatchVersionByProject: Record<string, number>;
  globalBoardVersion: number;
  globalDispatchVersion: number;
  taskDetailsVersion: number;
  taskVersionById: Record<string, number>;
  /** @deprecated Discussions feature removed from runtime; returns empty frozen array. */
  discussions: Discussion[];
  /** @deprecated Discussions feature removed from runtime; returns empty frozen object. */
  discussionDeltasById: Record<string, DiscussionDeltaEntry[]>;
  /** @deprecated Discussions feature removed from runtime; returns empty frozen object. */
  discussionVersionById: Record<string, number>;
  /** @deprecated Discussions feature removed from runtime; always null. */
  selectedDiscussionId: string | null;
  /** @deprecated No-op retained for out-of-boundary callers. */
  setSelectedDiscussionId: (id: string | null) => void;
  /** @deprecated No-op retained for out-of-boundary callers. */
  refreshDiscussions: () => Promise<void>;
  /** @deprecated Redirects to global_chat for out-of-boundary callers. */
  openDiscussion: (discussionId: string) => void;
  /** @deprecated No-op retained for out-of-boundary callers. */
  clearDiscussionDeltas: (discussionId: string) => void;
}
