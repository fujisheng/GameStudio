import type {
  AgentOverride,
  ApplyProjectStandardizationBody,
  Artifact,
  BlindReviewResult,
  Blocker,
  InboxItemReadStateValue,
  InboxReadState,
  BoardWorkerJobStatus,
  ActivityRoutingConfig,
  CapabilityPoolsConfig,
  CapabilityCategory,
  ChatInteractionMode,
  ChatQuote,
  ChatQuoteIntent,
  ChatQuoteScope,
  ChatQuoteSourceSession,
  ChatQuoteTargetKind,
  ClassifiedProjectDoc,
  Conversation,
  ConversationKind,
  DiscoveredLocalSkill,
  DiscoveredModelEffortOption,
  DiscoveredProviderModel,
  Discussion,
  DiscussionAttachment,
  DiscussionMessage,
  DiscussionMode,
  DiscussionStatus,
  DispatchActivityId,
  DispatchAttachment,
  DispatchDecisionRecord,
  DispatchPreset,
  DispatchRequestPhase,
  EffectiveModelCatalogEntry,
  ExecutionModelSource,
  ExploreOpenQuestion,
  ExplorePlan,
  ExplorePlanRevision,
  ExplorePlanStatus,
  ExploreTodoTask,
  CreativeReportCardPayload,
  ImageGenSourceSummary,
  IntentLane,
  PreMergeReviewMode,
  ProjectHookRule,
  ProjectHooksConfig,
  SprintContract,
  StandingRuleProposal,
  TasteProfile,
  TasteProfileCategory,
  ForceReleaseDependenciesRequest,
  TicketDependencyBlockedState,
  TicketDependencyProgress,
  TicketDependencySpec,
  UpdateTicketDependenciesRequest,
  ExecutionTraceBatchSummary,
  ExecutionTraceCoordinatorMeta,
  ExecutionTraceEdge,
  ExecutionTraceEdgeKind,
  ExecutionTraceNode,
  ExecutionTraceNodeKind,
  ExecutionTraceStep,
  ExecutionTraceStepKind,
  Gate,
  GlobalCoordStarterGenre,
  KnowledgeAdmissionScope,
  KnowledgeAdmissionStatus,
  KnowledgeCategory,
  KnowledgeDocStatus,
  KnowledgeDocType,
  KnowledgeExclusionReason,
  KnowledgeFileKind,
  KnowledgeSortBy,
  KnowledgeSourceGroup,
  LanDiscoveryStatusResponse,
  LanPairingRequestPublic,
  LanPairingStatus,
  LanServerInfo,
  ListTaskReportsQuery,
  Archetype,
  BatchTimelineScheduleInput,
  BoardTimelineResponse,
  BoardWorkEntry,
  BotProfile,
  BotProfileRevision,
  CreateArchetypeInput,
  CreateMemberTemplateInput,
  CreateMemoryFactInput,
  CreateMemoryTopicInput,
  CreateOrgTemplateInput,
  CreateOrgThreadInput,
  CreateWorkItemInput,
  CreateTaskDecisionInput,
  DocLinkedWorkItemSummary,
  DirectorDailyDigest,
  MemberMemoryAuditEntry,
  MemberMemoryExportBundle,
  MemberMemoryFact,
  MemberMemoryJournalEntry,
  MemberMemoryTopic,
  MemberTemplate,
  MemberTemplateExportBundle,
  MemberTemplateVersion,
  MemoryCompactionProposal,
  MemoryFreshnessSummary,
  OrgDelivery,
  OrgFeatureFlags,
  OrgGraphResponse,
  OrgGuardrailConfig,
  OrgGuardrailEvent,
  OrgInboxMessageItem,
  OrgMemberProposal,
  OrgMessage,
  OrgProjectCostSummary,
  OrgProjectPermissionsMap,
  OrgSettings,
  OrgTemplate,
  OrgTemplateExportBundle,
  OrgThread,
  AutoGroupPolicyMode,
  DelegationPolicyMode,
  DynamicGroupMeta,
  DynamicGroupStatus,
  MemberAgentListQuery,
  MemberAgentSpawnInput,
  MemberRuntimeTokenPolicy,
  OrgConcludeGroupInput,
  OrgCreateGroupInput,
  ProjectOrgRuntimeConfig,
  SummaryCadenceMode,
  SupervisorMission,
  SupervisorMissionStatus,
  TokenEconomyMode,
  AttachStudioMemberToProjectInput,
  CreateExternalChannelBindingInput,
  CreateOrgAutomationInput,
  CreateOrgBridgeTokenInput,
  CreateStudioMemberInput,
  ExternalChannelBinding,
  ExternalChannelDelivery,
  OrgAutomationRun,
  OrgBridgeTokenSummary,
  OrgMemberAutomation,
  StudioDirectoryMember,
  UpdateExternalChannelBindingInput,
  UpdateOrgAutomationInput,
  UpdateProjectMemberBindingInput,
  UpdateStudioMemberInput,
  BotTurn,
  CreateOrgMemberProposalInput,
  DecideOrgMemberProposalInput,
  PostOrgMessageInput,
  ProjectOrgMember,
  ProjectOrgSettings,
  TemplateFieldDiff,
  ConvertSessionToWorkItemInput,
  LinkSessionToWorkItemInput,
  SessionPurpose,
  WorkItemReviewPolicy,
  WorkItemSessionStats,
  TaskExceptionState,
  TaskLifecycleStage,
  DerivedTaskLifecycle,
  TransitionWorkItemInput,
  UpdateBotProfileInput,
  UpdateMemberTemplateInput,
  UpdateMemoryFactInput,
  UpdateMemoryTopicInput,
  UpdateOrgTemplateInput,
  UpdateWorkItemInput,
  WorkItem,
  WorkItemChecklistItem,
  WorkItemDepType,
  WorkItemDependency,
  WorkItemDetail,
  WorkItemEvent,
  WorkItemLink,
  WorkItemLinkKind,
  WorkItemLinkedExplorePlanSummary,
  WorkItemLinkedReportSummary,
  WorkItemPriority,
  WorkItemStatus,
  WorkItemTraceSummary,
  WorkItemType,
  ProjectDecisionMemberProposal,
  ProjectDecisionsResponse,
  ProjectProgressSummary,
  StudioOverviewNeedsYouBreakdown,
  StudioOverviewPendingDispatchDecision,
  LockScope,
  LockWaitQueueItem,
  MandateFidelityMetadata,
  Member,
  MemberKind,
  Message,
  MessageType,
  OutputLanguage,
  PairedDevice,
  Project,
  ProjectEngineType,
  ProjectExecutionTrace,
  ProjectMember,
  ProjectStatus,
  ProjectStructureAudit,
  ProjectStructureManifest,
  ProjectWorkspaceMode,
  ProtectedZone,
  RelayConnectionState,
  RelayPairingCodeResponse,
  RelayPublicConfig,
  RelayRuntimeStatus,
  RepoKind,
  ReportAnnotation,
  ReportAnnotationAnchor,
  ReportAnnotationConversion,
  ReportAnnotationConversionDispatchState,
  ReportAnnotationCountEntry,
  ReportAnnotationCountsResponse,
  ReportAnnotationDerivedTicket,
  ReportAnnotationKind,
  ReportAnnotationSplitStrategy,
  ReportAnnotationStatus,
  ReportAnnotationTargetKind,
  ReportAnnotationsResponse,
  ReportReviewConversionPayload,
  ConvertReportAnnotationsInput,
  ConvertReportAnnotationsResponse,
  CreateReportAnnotationInput,
  ListReportAnnotationsQuery,
  UpdateReportAnnotationInput,
  ResourceLock,
  RoleDepartment,
  RolePermissions,
  RoleProfile,
  RoleTier,
  RunKind,
  RunMessageMode,
  RunStatus,
  Runner,
  RunnerProjectBinding,
  SchedulingTaskType,
  ManualHandoffRequest,
  MergeConflictBrief,
  MergeConflictCategory,
  MergeEscalationDecision,
  MergeResolutionAttemptRecord,
  ModelAuthStatus,
  ModelCapabilityId,
  ModelCapabilityTier,
  ModelPoolConfig,
  ModelCatalogOverride,
  ModelCatalogOverrides,
  ModelFallbackPolicy,
  ModelFallbackTarget,
  ModelSwitchMode,
  NormalizedActivityRoutingConfig,
  NormalizedCapabilityPoolsConfig,
  PendingCoordinatorSwitch,
  ProviderCapabilityId,
  QuotaPoolCooldown,
  SchedulingInteraction,
  TaskDifficulty,
  SenderKind,
  CapabilityDoctorReport,
  CapabilityRunRequest,
  CapabilityRunResult,
  Skill,
  SkillDetailResponse,
  SkillReadinessReport,
  StandardizationApplyResult,
  StandardizationBackupSummary,
  StandardizationCheckItem,
  StandardizationGrade,
  StandardizationMode,
  StandardizationRollbackResult,
  SkillScope,
  SkillStatus,
  StudioGlobalBoardProjectPulse,
  StudioGlobalBoardQuery,
  StudioGlobalBoardResponse,
  StudioGlobalBoardTaskItem,
  StudioGlobalTaskReportBrief,
  StudioGlobalThreadStatus,
  StudioGlobalTicketStatus,
  SubscriptionQuotaItem,
  SubscriptionUsageSummary,
  SystemFontsResponse,
  TaskTypeRoutingConfig,
  TaskTypeRoutingRule,
  Task,
  TaskDependency,
  TaskDependencyCondition,
  TaskPriority,
  TrustLevel,
  TaskReportArchitecture,
  TaskReportArchitectureModule,
  TaskReportArtAssetKind,
  TaskReportArtAssetSpec,
  TaskReportArtAudioData,
  TaskReportBugfixData,
  TaskReportCompleteness,
  TaskReportDecisionItem,
  TaskReportDecisionOwner,
  TaskReportDesignData,
  TaskReportDiffFileStatus,
  TaskReportDiffFileSummary,
  TaskReportDiffFilesResponse,
  TaskDecisionRecord,
  TaskPublishedDocLink,
  PromoteTaskDecisionInput,
  UpdateTaskDecisionInput,
  UpsertWorkItemDocLinkInput,
  TaskReportDiffHunk,
  TaskReportDiffLine,
  TaskReportDiffLineType,
  TaskReportDiffSourceKind,
  TaskReportFileDiffResponse,
  TaskReportFileDiffState,
  TaskReportFindingConfidence,
  TaskReportImplementation,
  TaskReportOptionVerdict,
  TaskReportOutcome,
  TaskReportPayload,
  TaskReportQaCaseResult,
  TaskReportQaData,
  TaskReportQaDefectItem,
  TaskReportQaDefectSeverity,
  TaskReportQaDefectStatus,
  TaskReportQaMatrixItem,
  TaskReportQaVerdict,
  TaskReportReleaseArtifact,
  TaskReportReleaseOpsData,
  TaskReportRequirementStateItem,
  TaskReportRequirementStateValue,
  TaskReportResearchData,
  TaskReportResearchFinding,
  TaskReportResearchOption,
  TaskReportSource,
  TaskReportTechnicalChoice,
  TaskReportType,
  TaskReportTypedData,
  TaskReportUiInteractionChange,
  TaskReportUiUxData,
  TaskRun,
  TaskStatus,
  TaskType,
  GithubReleaseSyncInput,
  GithubReleaseSyncResult,
  UpdateChannel,
  UpdateDistributionStatus,
  UpdateRelayConfigInput,
  UpdateSubscriptionQuotaConfigInput,
  UpsertTaskReportInput,
  User,
  AvatarToneId,
  UserAvatarPresetId,
  UserPermission,
  UserRole,
  WorkflowRun,
  WorkflowStageDef,
  WorkflowTemplate,
  WorkerSendMode,
  WorkerSessionSummary,
  WorkerStreamEntry,
  WorkerLiveActivityProtocol,
  WorkerLivePhaseProtocol,
  WorkspaceDirEntry,
  WorkspaceDirEntryKind,
  WorkspaceDriveInfo,
  WorkspaceMode,
  WorkspaceQuickRoot,
  BrowseWorkspaceDirsResponse,
  CustomPluginPreviewStatusResponse,
  GenerateUnitySampleBody,
  ListStudioPluginsQuery,
  PluginSettingField,
  RegisterStudioPluginInput,
  StudioPluginKind,
  StudioPluginManifest,
  StudioPluginRecord,
  StudioPluginSource,
  StudioPluginStatus,
  TriggerUnityWebGLBuildBody,
  UnityEditorInstallation,
  UnityLiveConsoleEntry,
  UnityLiveControlBody,
  UnityLiveInputEvent,
  UnityLiveStartBody,
  UnityLiveStatus,
  UnityPreviewBuildInfo,
  UnityPreviewBuildJob,
  UnityPreviewBuildSource,
  UnityPreviewCompression,
  UnityPreviewStatusResponse,
  UnityProjectInspection,
  UpdateStudioPluginState,
  UpdateUnityPreviewConfigBody,
  OnboardingState,
  OnboardingStepStatus,
  OnboardingSummary,
  PatchOnboardingBody,
  BotReplyPolicy,
  BotTurnOutcome,
  CheckoutProgress,
  ExecutionAssigneeDisplay,
  ExecutionBucketCounts,
  ExecutionPhase,
  ExecutionPhaseBucket,
  ExecutionPhaseMeta,
  ExecutionRecoveryAction,
  ExecutionRecoveryActionKind,
  ExecutionTelemetry,
  ModelDegradationNotice,
  SchedulingErrorCategory,
  WorkspaceAlwaysIncludePreset,
  WorkspaceLfsMode,
  WorkspaceModeV2,
  WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import {
  UNITY_LIVE_WS_PATH,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  EXECUTION_PHASE_META,
  SCHEDULING_ERROR_META,
  classifySchedulingError,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  getAlwaysIncludePathsForPreset,
  isActivelyExecutingPhase,
  isAgentWorkingPhase,
  isAttentionPhase,
  isPreparingPhase,
  isQueuedOrWaitingPhase,
  isTerminalExecutionPhase,
  mapLegacyWorkspaceMode,
  normalizeWorkspacePolicyConfig,
  redactSensitiveText,
} from "@gamestudio/protocol";
import {
  bootstrapLocalDesktopSession,
  getAppSessionToken,
  getRelayAccessToken,
  getServerBaseUrl,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalLoopbackServerUrl,
  resolveApiUrl,
  resolveCustomWsUrl,
  resolveMediaUrl,
  resolveSandboxUrl,
  setAppSessionToken,
  usesAppBearerAuth,
} from "./runtime";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  WINDOWS_DRIVES_VIRTUAL_ROOT,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  validateRelayUrl,
} from "@gamestudio/protocol";

export {
  CHAT_MESSAGE_MAX_QUOTES,
  WINDOWS_DRIVES_VIRTUAL_ROOT,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  EXECUTION_PHASE_META,
  SCHEDULING_ERROR_META,
  classifySchedulingError,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  getAlwaysIncludePathsForPreset,
  isActivelyExecutingPhase,
  isAgentWorkingPhase,
  isAttentionPhase,
  isPreparingPhase,
  isQueuedOrWaitingPhase,
  isTerminalExecutionPhase,
  mapLegacyWorkspaceMode,
  normalizeWorkspacePolicyConfig,
  redactSensitiveText,
};

export type {
  BotReplyPolicy,
  BotTurnOutcome,
  CheckoutProgress,
  ExecutionAssigneeDisplay,
  ExecutionBucketCounts,
  ExecutionPhase,
  ExecutionPhaseBucket,
  ExecutionPhaseMeta,
  ExecutionRecoveryAction,
  ExecutionRecoveryActionKind,
  ExecutionTelemetry,
  ModelDegradationNotice,
  SchedulingErrorCategory,
  WorkspaceAlwaysIncludePreset,
  WorkspaceLfsMode,
  WorkspaceModeV2,
  WorkspacePolicyConfig,
};

export type {
  BlindReviewResult,
  ChatInteractionMode,
  ChatQuote,
  ChatQuoteIntent,
  ChatQuoteScope,
  ChatQuoteSourceSession,
  ChatQuoteTargetKind,
  ExecutionModelSource,
  ExecutionTraceBatchSummary,
  ExploreOpenQuestion,
  ExplorePlan,
  ExplorePlanRevision,
  ExplorePlanStatus,
  ExploreTodoTask,
  CreativeReportCardPayload,
  IntentLane,
  MandateFidelityMetadata,
  ManualHandoffRequest,
  ModelFallbackPolicy,
  ModelFallbackTarget,
  ModelSwitchMode,
  PendingCoordinatorSwitch,
  PreMergeReviewMode,
  ProjectHookRule,
  ProjectHooksConfig,
  QuotaPoolCooldown,
  SchedulingInteraction,
  SprintContract,
  StandingRuleProposal,
  TasteProfile,
  TasteProfileCategory,
  ForceReleaseDependenciesRequest,
  TicketDependencyBlockedState,
  TicketDependencyProgress,
  TicketDependencySpec,
  UpdateTicketDependenciesRequest,
  ExecutionTraceCoordinatorMeta,
  ExecutionTraceEdge,
  ExecutionTraceEdgeKind,
  ExecutionTraceNode,
  ExecutionTraceNodeKind,
  ExecutionTraceStep,
  ExecutionTraceStepKind,
  ProjectExecutionTrace,
  BrowseWorkspaceDirsResponse,
  WorkspaceDirEntry,
  WorkspaceDirEntryKind,
  WorkspaceDriveInfo,
  WorkspaceQuickRoot,
  LanDiscoveryStatusResponse,
  LanPairingRequestPublic,
  LanPairingStatus,
  LanServerInfo,
  PairedDevice,
  SubscriptionQuotaItem,
  SubscriptionUsageSummary,
  UpdateSubscriptionQuotaConfigInput,
  CustomPluginPreviewStatusResponse,
  GenerateUnitySampleBody,
  ListStudioPluginsQuery,
  PluginSettingField,
  RegisterStudioPluginInput,
  StudioPluginKind,
  StudioPluginManifest,
  StudioPluginRecord,
  StudioPluginSource,
  StudioPluginStatus,
  TriggerUnityWebGLBuildBody,
  UnityEditorInstallation,
  UnityPreviewBuildInfo,
  UnityPreviewBuildJob,
  UnityPreviewBuildSource,
  UnityPreviewCompression,
  UnityPreviewStatusResponse,
  UnityProjectInspection,
  UpdateStudioPluginState,
  UpdateUnityPreviewConfigBody,
  OnboardingState,
  OnboardingStepStatus,
  OnboardingSummary,
  PatchOnboardingBody,
  TrustLevel,
  KnowledgeCategory,
  KnowledgeFileKind,
  KnowledgeDocStatus,
  KnowledgeSourceGroup,
  KnowledgeSortBy,
  WorkspaceMode,
};

export type StarterGameGenre = GlobalCoordStarterGenre;

export type BlueprintStage =
  | "ideation"
  | "concept_review"
  | "blueprints"
  | "task_plan"
  | "executing"
  | "review_done";

export type BlueprintDocKey = "concept" | "tech" | "art" | "gameplay" | "qa";

export interface PlannedTaskItem {
  key: string;
  title: string;
  description: string;
  discipline: "design" | "tech" | "art" | "config" | "qa";
  taskType: TaskType;
  capabilitySlugs: string[];
  dependsOnKeys: string[];
  acceptanceCriteria: string;
  requireGate: boolean;
}

export interface BlueprintRevisionEntry {
  id: string;
  targetDoc: BlueprintDocKey;
  note: string;
  createdTaskId: string | null;
  notifiedRunIds: string[];
  createdAt: number;
}

export interface ProjectBlueprint {
  projectId: string;
  stage: BlueprintStage;
  ideaMd: string;
  conceptDocMd: string;
  techDocMd: string;
  artDocMd: string;
  gameplayDocMd: string;
  qaDocMd: string;
  plannedTasks: PlannedTaskItem[];
  revisionHistory: BlueprintRevisionEntry[];
  discussionId: string | null;
  activeWorkflowRunId: string | null;
  pendingAiAction: string | null;
  updatedAt: number;
}

export interface CreateProjectFromIdeaPayload {
  name?: string;
  idea: string;
  genre?: StarterGameGenre;
  artStyle?: string;
  runnerId?: string;
  parentDir?: string;
  autoStartResearch?: boolean;
  orgTemplateSlug?: string | null;
}

export interface CreateProjectFromIdeaResponse {
  project: Project;
  binding: RunnerProjectBinding | null;
  discussion: Discussion;
  blueprint: ProjectBlueprint;
  previewUrl: string;
  aiDispatched: boolean;
  warning: string | null;
}

export interface ProjectArtifactsResponse {
  artifacts: ArtifactRecord[];
  hasLiveWebPreview: boolean;
  liveWebPreviewUrl: string | null;
}

export interface ArtifactRecord extends Artifact {
  thumbnailReady: boolean;
}

export interface BlockerInboxItem extends Blocker {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

export interface GateInboxItem extends Gate {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

export interface RunnerTokenInfo {
  id: string;
  name: string;
  runnerId: string | null;
  revokedAt: number | null;
  createdAt: number;
}

export interface CreatedRunnerToken {
  id: string;
  name: string;
  plainToken: string;
}

export interface ProjectMemberWithProfile extends ProjectMember {
  member: Member;
}

export interface TaskDetailResponse {
  task: Task;
  subtasks: Task[];
  runs: TaskRun[];
  blockers: Blocker[];
  gates: Gate[];
  artifacts: ArtifactRecord[];
}

export interface GlobalChatItem {
  conversationId: string | null;
  project: {
    id: string;
    name: string;
    slug: string;
    priority: number;
    status: ProjectStatus;
  };
  task: {
    id: string;
    title: string;
    status: TaskStatus;
    taskType: TaskType;
    priority: TaskPriority;
    progressPct: number;
    statusSummary: string;
    assigneeMemberId: string | null;
  };
  assignee: {
    id: string;
    displayName: string;
    roleSlug: string;
    agentId: string;
  } | null;
  latestRun: {
    id: string;
    status: RunStatus;
    runKind: RunKind;
    runnerId: string;
    agentId: string;
    externalSessionId: string | null;
    startedAt: number;
    endedAt: number | null;
  } | null;
  lastMessage: {
    id: string;
    senderKind: SenderKind;
    msgType: MessageType;
    bodyMd: string;
    createdAt: number;
  } | null;
}

export interface TaskMessagesResponse {
  conversation: Conversation;
  items: Message[];
  nextCursor: string | null;
}

export interface LockSnapshot {
  locks: ResourceLock[];
  waitQueue: LockWaitQueueItem[];
}

export type DispatchThreadStatus =
  | "idle"
  | "planning"
  | "working"
  | "needs_you"
  | "new_outcome"
  | "error"
  | "paused";
export type DispatchMessageRole = "user" | "dispatcher" | "system";
export type DispatchMessageKind =
  | "text"
  | "progress_capsule"
  | "decision_card"
  | "outcome_card"
  | "error";
export type DispatchMessageStatus =
  | "sent"
  | "pending_decision"
  | "resolved"
  | "superseded";
export type WorkerJobStatus = BoardWorkerJobStatus;

export type { DiscoveredModelEffortOption, DiscoveredProviderModel };

export interface DiscoveredProviderInfo {
  id: string;
  displayName: string;
  available: boolean;
  resolvedPath: string | null;
  version: string | null;
  supportsHttpMcp: boolean;
  supportsStdioMcp: boolean;
  supportsImagePrompt?: boolean;
  capabilities?: ProviderCapabilityId[];
  modes?: string[];
  defaultModelId?: string | null;
  thoughtConfigOptionId?: string | null;
  supportsEffort?: boolean;
  models?: DiscoveredProviderModel[];
  error?: string | null;
}

export interface ProviderCatalogSummary {
  id: string;
  displayName: string;
  available: boolean;
  version: string | null;
  supportsHttpMcp: boolean;
  supportsStdioMcp: boolean;
  supportsImagePrompt: boolean;
  supportsEffort: boolean;
  defaultModelId: string | null;
  capabilities: ProviderCapabilityId[];
  modelCount: number;
  imageGenSources?: ImageGenSourceSummary[];
  error?: string | null;
}

export interface DiscoveredCatalogModelEntry extends EffectiveModelCatalogEntry {
  inPool: boolean;
  authStatus: ModelAuthStatus;
  isFreeTier: boolean;
  isNew: boolean;
  defaultCells: Record<string, TaskDifficulty>;
}

export interface EffectiveModelCatalogResponse {
  providers: ProviderCatalogSummary[];
  models: EffectiveModelCatalogEntry[];
  overrides: ModelCatalogOverrides;
  imageGenSources?: ImageGenSourceSummary[];
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelPool?: ModelPoolConfig;
  seededHint?: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
  cooldowns?: QuotaPoolCooldown[];
  poolBufferExhaustedKeys?: string[];
  dailyBudgetExceeded?: boolean;
  discoveredModels?: DiscoveredCatalogModelEntry[];
}

export interface SimulateDispatchPayload {
  activity?: DispatchActivityId;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  requiredTags?: ModelCapabilityId[];
  modelPoolOverride?: ModelPoolConfig;
  preferredCapabilities?: ModelCapabilityId[];
  requiredCliCapabilities?: ProviderCapabilityId[];
  hasImages?: boolean;
  estimatedContextTokens?: number;
  phase?: DispatchRequestPhase;
  currentTarget?: {
    providerId: string;
    modelId: string | null;
    effort?: string | null;
  };
  explicitOverride?: {
    providerId: string;
    modelId?: string;
    effort?: string;
  } | null;
  heterogeneousFrom?: {
    providerId: string;
    modelId: string | null;
  };
  simulateCooledPools?: string[];
  visitedPools?: string[];
  dailyBudgetExceeded?: boolean;
  allowTextFallbackForImages?: boolean;
  allowUpwardTierBorrow?: boolean;
  allowFreeTier?: boolean;
}

export interface RuntimeStatus {
  available: boolean;
  appRunning: boolean;
  reachable: boolean;
  driverName: string;
  runtimeId: string | null;
  appVersion: string | null;
  hosts: Array<{
    id: string;
    name: string;
    kind: string;
    machineName?: string;
    platform?: string;
  }>;
  agents: Array<{ id: string; name: string; default: boolean }>;
  providers?: DiscoveredProviderInfo[];
  error?: string | null;
}

export type WorkerLivePhase = WorkerLivePhaseProtocol;

export type WorkerLiveActivity = WorkerLiveActivityProtocol;

export interface TicketRecoveryInfo {
  state: "waiting_network" | "auto_retrying";
  reason: string;
  attempt: number;
  nextRetryAt: number | null;
}

export interface SchedulingTicket {
  id: string;
  projectId: string;
  title: string;
  mandate: string;
  producerVerbatim?: string | null;
  coordinatorSummary?: string | null;
  mandateFidelity?: MandateFidelityMetadata | null;
  roleLabel: string;
  taskType?: SchedulingTaskType;
  status: StudioGlobalTicketStatus;
  workspaceMode: "isolated_worktree" | "serial_shared";
  worktreePath: string | null;
  branchName: string | null;
  baseGitRef: string | null;
  targetBranch: string | null;
  mergeCommitSha: string | null;
  retainedReason: string | null;
  dependsOn: string[];
  dependencySpec?: TicketDependencySpec | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
  dependencyProgress?: TicketDependencyProgress | null;
  drainDeferCount?: number;
  originMessageId: string | null;
  activeAssignmentId: string | null;
  providerId: string;
  modelId: string | null;
  modelTier?: ModelTier;
  modelSource?: ExecutionModelSource;
  latestReport: {
    state: "progress" | "ready" | "blocked" | "failed" | "dropped";
    summary: string;
    humanAction?: string | null;
    deliverables?: string[];
    verificationEvidence?: string;
  } | null;
  humanAction: string | null;
  handedBackTriggers: string[];
  liveActivity?: WorkerLiveActivity | null;
  recovery?: TicketRecoveryInfo | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  requestedWorkspaceMode?: WorkspaceModeV2 | null;
  ownerMemberId?: string | null;
  itemId?: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export interface MergeQueueItem {
  id: string;
  projectId: string;
  ticketId: string;
  status:
    | "queued"
    | "rebasing"
    | "gate_checking"
    | "integrating"
    | "needs_human"
    | "merged"
    | "discarded";
  tier: "L0" | "L1" | "L2";
  mergeStrategy: "no_ff" | "squash";
  requireApproval: boolean;
  conflictingFiles: string[];
  gateReport: Record<string, unknown> | null;
  integratorAttempts: number;
  mergedCommitSha: string | null;
  lastError: string | null;
  conflictClassification?: MergeConflictCategory | null;
  escalationReason?: MergeEscalationDecision | null;
  resolutionAudit?: MergeResolutionAttemptRecord[];
  createdAt: number;
  updatedAt: number;
  mergedAt: number | null;
}

/** Legacy routing model tier ("t1" | "t2" | "t3"), distinct from protocol v3 ModelTier ("high" | "medium" | "low" | "free"). */
export type ModelTier = Exclude<ModelCapabilityTier, "free">;

export interface GateCheckItem {
  name: string;
  ok: boolean;
  severity: "hard" | "advisory";
  detail: string;
}

export interface GateReport {
  status: "passed" | "failed" | "skipped";
  checks: GateCheckItem[];
  ranAt: number;
}

export interface DispatchCompactionRecord {
  id: string;
  projectId: string;
  seqNo: number;
  coveredMessageCount: number;
  coveredFromAt: number | null;
  coveredToAt: number | null;
  summaryMd: string;
  constraintsAdded: string[];
  openItems: string[];
  sourceRefs: string[];
  estimatedTokensSaved: number;
  createdAt: number;
}

export interface ProjectLedgersPayload {
  workspaceRoot: string | null;
  constraintsPath: string;
  repoMapPath: string;
  stateDigestPath: string;
  constraintsMd: string;
  repoMapMd: string;
  stateDigestMd: string;
  updatedAt: number;
}

export interface ProjectMetricsPayload {
  projectId: string;
  totalJobs: number;
  doneJobs: number;
  failedJobs: number;
  activeJobs: number;
  tierBreakdown: Record<ModelTier, number>;
  gatePassedCount: number;
  gateFailedCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  todayStudioCostUsd: number;
  dailyBudgetUsd: number;
  compactionCount: number;
  estimatedTokensSaved: number;
  skillsSummary: {
    activeCount: number;
    staleCount: number;
    lowSuccessCount: number;
  };
}

export interface EvolutionProposal {
  id: string;
  projectId: string | null;
  projectName?: string;
  sourceJobId: string | null;
  triggerKind: string;
  proposalKind:
    | "constraint"
    | "project_skill"
    | "studio_skill"
    | "workflow_template"
    | "tool_script";
  slug: string;
  title: string;
  rationaleMd: string;
  evidence: Record<string, unknown>;
  payload: Record<string, unknown>;
  verificationStatus: "pending" | "passed" | "failed";
  verificationLog: string;
  status: "draft" | "approved" | "rejected";
  targetRef: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface StudioSettings {
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort?: string;
  workerAgent: string;
  workerModel: string;
  workerEffort?: string;
  outputLanguage?: OutputLanguage;
  trustLevel: TrustLevel;
  maxAutoHealRounds: number;
  fastPathEnabled?: boolean;
  tierT1Model?: string;
  tierT2Model?: string;
  tierT3Model?: string;
  dailyBudgetUsd?: number;
  workerStallTimeoutSec?: number;
  evolutionMode?: "off" | "approval_required" | "auto_project";
  maxConcurrentWorkers?: number;
  mergeAutoL0?: boolean;
  mergeStrategy?: "no_ff" | "squash";
  taskRouting?: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy?: ModelFallbackPolicy;
  dispatchSchemaVersion?: 1 | 2 | 3;
  dispatchPreset?: DispatchPreset;
  modelCatalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  modelPool?: ModelPoolConfig;
  orgSettings?: OrgSettings;
  updatedAt: number;
}

export interface ProjectDispatchThread {
  projectId: string;
  orcaEnvironment?: string;
  orcaRepoId?: string | null;
  orcaRepoPath: string | null;
  orcaRunId?: string | null;
  dispatcherAgent: string | null;
  dispatcherModel: string | null;
  effectiveDispatcherAgent?: string;
  effectiveDispatcherModel?: string | null;
  effectiveDispatcherModelLabel?: string;
  dispatcherModelSource?: ExecutionModelSource;
  pendingCoordinatorSwitch?: PendingCoordinatorSwitch | null;
  status: DispatchThreadStatus;
  activeGoal: string;
  latestDigest: string;
  lastError: string | null;
  interruptedTurn?: { userInput: string; startedAt: number } | null;
  compactedUpToAt?: number | null;
  compactionCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface DispatchMessage {
  id: string;
  projectId: string;
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  contentMd: string;
  payload: Record<string, unknown>;
  status: DispatchMessageStatus;
  decisionChoice: string | null;
  authorUserId?: string | null;
  authorMemberId?: string | null;
  authorDisplayName?: string | null;
  authorKind?: string | null;
  resolvedByUserId?: string | null;
  resolvedByMemberId?: string | null;
  resolvedByDisplayName?: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface WorkerJob {
  id: string;
  projectId: string;
  dispatchMessageId: string | null;
  orcaEnvironment?: string;
  orcaRunId?: string | null;
  orcaDispatchId: string | null;
  taskTitle: string;
  roleLabel: string;
  taskType?: SchedulingTaskType;
  agentId: string;
  modelId: string | null;
  modelEffort?: string | null;
  effectiveModelLabel?: string;
  modelSource?: ExecutionModelSource;
  runtimeDetectedModel?: string | null;
  worktreeMode: string;
  skillIds: string[];
  specMd: string;
  producerVerbatim?: string | null;
  coordinatorSummary?: string | null;
  mandateFidelity?: MandateFidelityMetadata | null;
  intentLane?: IntentLane | null;
  sprintContract?: SprintContract | null;
  dependsOnJobIds: string[];
  ownerMemberId?: string | null;
  itemId?: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  ticketStatus?: SchedulingTicket["status"] | null;
  dependencySpec?: TicketDependencySpec | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
  dependencyProgress?: TicketDependencyProgress | null;
  drainDeferCount?: number;
  attemptNo: number;
  maxAutoHealRounds: number;
  status: WorkerJobStatus;
  lastError: string | null;
  resultSummary: string | null;
  previewUrl: string | null;
  blockedReason?: string | null;
  baseGitRef?: string | null;
  checkpointPath?: string | null;
  modelTier?: ModelTier;
  gateStatus?: string | null;
  gateReport?: GateReport | null;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  resumeMode?: string | null;
  startedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  archivedAt?: number | null;
  archivedReason?: string | null;
  deliverables?: KnowledgeItemRef[];
  referencedDocs?: KnowledgeItemRef[];
  liveActivity?: WorkerLiveActivity | null;
  recovery?: TicketRecoveryInfo | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  workspaceMode?: WorkspaceModeV2 | null;
  activeWorkersCount?: number;
  workerSessions?: WorkerSessionSummary[];
}

  export type {
  ApplyProjectStandardizationBody,
  ClassifiedProjectDoc,
  KnowledgeAdmissionScope,
  KnowledgeAdmissionStatus,
  KnowledgeDocType,
  KnowledgeExclusionReason,
  ListTaskReportsQuery,
  ProjectStructureAudit,
  ProjectStructureManifest,
  ProtectedZone,
  ReportAnnotation,
  ReportAnnotationAnchor,
  ReportAnnotationConversion,
  ReportAnnotationConversionDispatchState,
  ReportAnnotationCountEntry,
  ReportAnnotationCountsResponse,
  ReportAnnotationDerivedTicket,
  ReportAnnotationKind,
  ReportAnnotationSplitStrategy,
  ReportAnnotationStatus,
  ReportAnnotationTargetKind,
  ReportAnnotationsResponse,
  ReportReviewConversionPayload,
  ConvertReportAnnotationsInput,
  ConvertReportAnnotationsResponse,
  CreateReportAnnotationInput,
  ListReportAnnotationsQuery,
  UpdateReportAnnotationInput,
  StandardizationApplyResult,
  StandardizationBackupSummary,
  StandardizationCheckItem,
  StandardizationGrade,
  StandardizationMode,
  StandardizationRollbackResult,
  TaskReportArchitecture,
  TaskReportArchitectureModule,
  TaskReportArtAssetKind,
  TaskReportArtAssetSpec,
  TaskReportArtAudioData,
  TaskReportBugfixData,
  TaskReportCompleteness,
  TaskReportDecisionItem,
  TaskReportDecisionOwner,
  TaskReportDesignData,
  TaskReportDiffFileStatus,
  TaskReportDiffFileSummary,
  TaskReportDiffFilesResponse,
  TaskReportDiffHunk,
  TaskReportDiffLine,
  TaskReportDiffLineType,
  TaskReportDiffSourceKind,
  TaskReportFileDiffResponse,
  TaskReportFileDiffState,
  TaskReportFindingConfidence,
  TaskReportImplementation,
  TaskReportOptionVerdict,
  TaskReportOutcome,
  TaskReportPayload,
  TaskReportQaCaseResult,
  TaskReportQaData,
  TaskReportQaDefectItem,
  TaskReportQaDefectSeverity,
  TaskReportQaDefectStatus,
  TaskReportQaMatrixItem,
  TaskReportQaVerdict,
  TaskReportReleaseArtifact,
  TaskReportReleaseOpsData,
  TaskReportRequirementStateItem,
  TaskReportRequirementStateValue,
  TaskReportResearchData,
  TaskReportResearchFinding,
  TaskReportResearchOption,
  TaskReportSource,
  TaskReportTechnicalChoice,
  TaskReportType,
  TaskReportTypedData,
  TaskReportUiInteractionChange,
  TaskReportUiUxData,
  UpsertTaskReportInput,
};

export interface KnowledgeItemRef {
  path: string;
  name: string;
  title: string;
  category: KnowledgeCategory;
  kind: KnowledgeFileKind;
  rawUrl?: string;
  docStatus?: KnowledgeDocStatus;
  sourceGroup?: KnowledgeSourceGroup;
  docType?: KnowledgeDocType;
  admissionStatus?: KnowledgeAdmissionStatus;
}

export interface ProjectKnowledgeItem extends KnowledgeItemRef {
  sizeBytes: number;
  updatedAt: number;
  excerpt: string;
  docStatus?: KnowledgeDocStatus;
  sourceGroup?: KnowledgeSourceGroup;
  docType?: KnowledgeDocType;
  admissionStatus?: KnowledgeAdmissionStatus;
  exclusionReason?: KnowledgeExclusionReason;
  exclusionDetail?: string;
  docVersion?: string;
  supersedes?: string;
  supersededBy?: string;
  isLedger?: boolean;
  producedByJobId?: string | null;
  producedByRole?: string | null;
  producedByTitle?: string | null;
  linkedWorkItems?: DocLinkedWorkItemSummary[];
}

export interface ExcludedKnowledgeCandidate {
  path: string;
  name: string;
  title: string;
  category: KnowledgeCategory;
  kind: KnowledgeFileKind;
  docType: KnowledgeDocType;
  exclusionReason: KnowledgeExclusionReason;
  exclusionDetail: string;
  rawUrl?: string;
  sizeBytes: number;
  updatedAt: number;
  excerpt: string;
  producedByJobId?: string | null;
  producedByRole?: string | null;
  producedByTitle?: string | null;
}

export interface KnowledgeGovernanceSummary {
  totalScanned: number;
  admittedCount: number;
  excludedCount: number;
  excludedByReason: Record<KnowledgeExclusionReason, number>;
  excludedItems: ExcludedKnowledgeCandidate[];
}

export interface ProjectKnowledgeListing {
  workspaceRoot: string | null;
  counts: Record<KnowledgeCategory | "all", number>;
  lifecycleCounts?: Record<KnowledgeDocStatus, number>;
  sourceCounts?: Record<KnowledgeSourceGroup, number>;
  kindCounts?: Partial<Record<KnowledgeFileKind, number>>;
  governance?: KnowledgeGovernanceSummary;
  items: ProjectKnowledgeItem[];
}

export interface TaskReportProcessArtifact {
  path: string;
  name: string;
  title: string;
  category: string;
  kind: string;
  docType?: string;
  rawUrl?: string;
}

export interface TaskReportRecord {
  taskId: string;
  projectId: string;
  title: string;
  roleLabel: string;
  taskType?: SchedulingTaskType;
  reportType?: TaskReportType;
  reportTypeInferred?: boolean;
  status: string;
  source: TaskReportSource;
  agentId: string | null;
  modelId: string | null;
  modelTier: string | null;
  attemptNo: number;
  branchName: string | null;
  mergeCommitSha: string | null;
  durationMs: number | null;
  executiveSummary: string;
  decisions: TaskReportDecisionItem[];
  technicalChoices: TaskReportTechnicalChoice[];
  architecture: TaskReportArchitecture;
  implementation: TaskReportImplementation;
  outcome: TaskReportOutcome;
  typedData?: TaskReportTypedData;
  gateReport: GateReport | null;
  processArtifacts: TaskReportProcessArtifact[];
  wikiDocsUpdated: KnowledgeItemRef[];
  completeness: TaskReportCompleteness;
  reportMdPath: string | null;
  markdownContent: string;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  workItemId?: string | null;
  workItemIds?: string[];
  workItemNumber?: number | null;
  workItemTitle?: string | null;
  explorePlanId?: string | null;
  sourceSessionId?: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  isPersonalSessionReport?: boolean;
}

export interface ProjectRollupDecisionItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  title: string;
  decision: string;
  rationale: string;
  owner: string;
  updatedAt: number;
}

export interface ProjectRollupTechChoiceItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  topic: string;
  chosen: string;
  rationale: string;
  alternatives: string[];
  updatedAt: number;
}

export interface ProjectRollupArchitectureHighlight {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  overview: string;
  modulesCount: number;
  dataFlow: string;
  updatedAt: number;
}

export interface ProjectRollupVisualDeliverableItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  summary: string;
  previewImageUrl?: string;
  assetCount: number;
  updatedAt: number;
}

export interface ProjectRollupDesignResearchItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  headline: string;
  detail: string;
  updatedAt: number;
}

export interface ProjectRollupQaBugfixItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  badgeLabel: string;
  headline: string;
  detail: string;
  updatedAt: number;
}

export interface ProjectTaskReportsSummary {
  totalTasks: number;
  completedTasks: number;
  runningTasks: number;
  attentionTasks: number;
  structuredReportsCount: number;
  synthesizedReportsCount: number;
  coveragePercent: number;
  totalDecisionsCount: number;
  totalTechChoicesCount: number;
  totalProcessArtifactsCount: number;
  reportTypeCounts?: Partial<Record<TaskReportType, number>>;
  recentDecisions: ProjectRollupDecisionItem[];
  recentTechChoices: ProjectRollupTechChoiceItem[];
  architectureHighlights: ProjectRollupArchitectureHighlight[];
  recentVisualDeliverables?: ProjectRollupVisualDeliverableItem[];
  recentDesignAndResearchHighlights?: ProjectRollupDesignResearchItem[];
  recentQaAndBugfixHighlights?: ProjectRollupQaBugfixItem[];
}

export interface ProjectTaskReportsResponse {
  summary: ProjectTaskReportsSummary;
  reports: TaskReportRecord[];
  unlinkedProcessArtifacts: ExcludedKnowledgeCandidate[];
}

export interface DispatchProjectOverviewItem {
  projectId: string;
  projectName: string;
  slug: string;
  engineType: ProjectEngineType;
  status: DispatchThreadStatus;
  activeWorkersCount: number;
  runningCount?: number;
  queuedCount?: number;
  attentionCount?: number;
  reportCount?: number;
  totalJobsCount?: number;
  doneJobsCount?: number;
  pendingDecisionCount: number;
  activeGoal: string;
  latestDigest: string;
  repoPath: string | null;
  orcaEnvironment?: string;
  dispatcherAgent: string;
  dispatcherModel: string;
  updatedAt: number;
}

export interface PendingDecisionItem {
  messageId: string;
  projectId: string;
  projectName: string;
  title: string;
  question: string;
  options: Array<{ id: string; label: string; description?: string }>;
  createdAt: number;
  scope?: "project" | "global";
  linkedProjectId?: string | null;
  linkedProjectMessageId?: string | null;
  mergeQueueDecision?: boolean;
  conflictingFiles?: string[];
  worktreePath?: string | null;
  mergeConflictBrief?: MergeConflictBrief | null;
}

export interface StudioGlobalOverviewThread {
  status: DispatchThreadStatus;
  activeGoal: string;
  latestDigest: string;
  pendingDecisionCount: number;
  updatedAt: number;
}

export type AuthSessionKind = "local_desktop_auto" | "standard";

export interface AuthMeResponse {
  user: User;
  producerMemberId: string;
  memberId?: string;
  sessionKind?: AuthSessionKind;
}

export interface DispatchOverview {
  projects: DispatchProjectOverviewItem[];
  pendingDecisions: PendingDecisionItem[];
  pendingEvolutionCount?: number;
  pendingEvolutions?: EvolutionProposal[];
  globalThread?: StudioGlobalOverviewThread | null;
  runningCount?: number;
  attentionCount?: number;
  doneTodayCount?: number;
}

export {
  STUDIO_GLOBAL_SCOPE_ID,
  computeProjectProgressSummary,
  deriveTaskLifecycleStage,
} from "@gamestudio/protocol";
export type {
  DerivedTaskLifecycle,
  ProjectDecisionMemberProposal,
  ProjectDecisionsResponse,
  ProjectProgressSummary,
  StudioGlobalBoardProjectPulse,
  StudioGlobalBoardQuery,
  StudioGlobalBoardResponse,
  StudioGlobalBoardTaskItem,
  StudioGlobalTaskReportBrief,
  StudioGlobalThreadStatus,
  StudioOverviewNeedsYouBreakdown,
  StudioOverviewPendingDispatchDecision,
  TaskExceptionState,
  TaskLifecycleStage,
  WorkItemLinkedExplorePlanSummary,
  WorkItemLinkedReportSummary,
  WorkItemTraceSummary,
};

export interface StudioGlobalThread {
  id: "global";
  dispatcherAgent: string;
  dispatcherModel: string;
  effectiveDispatcherAgent?: string;
  effectiveDispatcherModel?: string | null;
  effectiveDispatcherModelLabel?: string;
  status: StudioGlobalThreadStatus;
  pendingCoordinatorSwitch?: PendingCoordinatorSwitch | null;
  activeGoal: string;
  latestDigest: string;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StudioGlobalDispatchMessage {
  id: string;
  role: "user" | "dispatcher" | "system";
  kind: DispatchMessageKind;
  contentMd: string;
  payload: Record<string, unknown>;
  targetProjectIds: string[];
  linkedProjectId: string | null;
  linkedProjectMessageId: string | null;
  status: "sent" | "pending_decision" | "resolved" | "error";
  decisionChoice: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface StudioGlobalDispatchState {
  thread: StudioGlobalThread;
  messages: StudioGlobalDispatchMessage[];
  messagePagination?: DispatchMessagePagination;
  userMessageOutline?: DispatchOutlineItem[];
  activeTickets?: unknown[];
  pendingDecisionIds?: string[];
}

export interface StudioGlobalMessagesPage {
  messages: StudioGlobalDispatchMessage[];
  pagination: DispatchMessagePagination;
  targetFound?: boolean;
}

export interface DispatchMessagePagination {
  totalCount: number;
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  oldestCursor: string | null;
  newestCursor: string | null;
}

export interface DispatchOutlineItem {
  id: string;
  turnIndex: number;
  preview: string;
  createdAt: number;
}

export interface DispatchMessagesPage {
  messages: DispatchMessage[];
  pagination: DispatchMessagePagination;
  targetFound?: boolean;
}

export interface ProjectDispatchState {
  thread: ProjectDispatchThread;
  messages: DispatchMessage[];
  jobs: WorkerJob[];
  archivedJobsCount?: number;
  archivedDagTasksCount?: number;
  skills: Skill[];
  screenshots?: Array<{ name: string; url: string }>;
  knowledgeCount?: number;
  compactionsCount?: number;
  latestCompaction?: DispatchCompactionRecord | null;
  pendingEvolutionsCount?: number;
  metrics?: ProjectMetricsPayload;
  messagePagination?: DispatchMessagePagination;
  userMessageOutline?: DispatchOutlineItem[];
  pendingDecisionIds?: string[];
}

export interface WorkerLogEntry {
  id?: string;
  role?: string;
  subject?: string;
  body: string;
  createdAt?: string | number | null;
}

export type { WorkerSendMode, WorkerSessionSummary, WorkerStreamEntry };

export interface WorkerLogsResponse {
  job: WorkerJob;
  workers?: WorkerSessionSummary[];
  activeWorkersCount?: number;
  canSendMessage?: boolean;
  sendMode?: WorkerSendMode;
  cannotSendReason?: string | null;
  liveActivity?: WorkerLiveActivity | null;
  telemetry?: ExecutionTelemetry | null;
  entries?: WorkerStreamEntry[];
  messages: WorkerLogEntry[];
}

export interface SendWorkerMessageResponse {
  accepted?: boolean;
  job: WorkerJob;
  entry?: WorkerStreamEntry;
  deliveryStatus?: WorkerStreamEntry["deliveryStatus"];
  sendMode?: WorkerSendMode;
}

export interface CreateProjectPayload {
  slug: string;
  name: string;
  description?: string;
  engineType: ProjectEngineType;
  priority?: number;
  status?: ProjectStatus;
  defaultWorkspaceMode?: ProjectWorkspaceMode;
  baseBranch?: string;
  gitRemote?: string;
  artifactRetentionDays?: number;
  settings?: Record<string, unknown>;
  orgTemplateSlug?: string | null;
}

export type UpdateProjectPayload = Partial<CreateProjectPayload>;

export interface UpsertBindingPayload {
  runnerId: string;
  localPath: string;
  repoKind?: RepoKind;
  adapterMetadata?: Record<string, unknown>;
  projectLocks?: string[];
  isPrimary?: boolean;
  enabled?: boolean;
}

export interface AssignProjectMemberPayload {
  memberId: string;
  roleOverrideId?: string | null;
  runnerOverrideId?: string | null;
  enabled?: boolean;
}

export interface CreateSkillPayload {
  slug: string;
  scope: SkillScope;
  projectId?: string | null;
  name: string;
  description?: string;
  contentMd: string;
  bundlePath?: string | null;
  requiredTools?: string[];
  requiredLocks?: string[];
  category?: CapabilityCategory;
  preferredAgentId?: string | null;
  checklist?: string[];
  expectedOutputs?: string[];
  tags?: string[];
  engines?: ProjectEngineType[];
  taskTypes?: SchedulingTaskType[];
  genres?: string[];
  license?: string | null;
  upstream?: string | null;
  status?: SkillStatus;
}

export type UpdateSkillPayload = Partial<
  Omit<CreateSkillPayload, "scope" | "projectId">
>;

export interface CreateRolePayload {
  slug: string;
  name: string;
  department: RoleDepartment;
  tier: RoleTier;
  systemPrompt?: string;
  skillIds?: string[];
  defaultAgentId: string;
  defaultModel?: string | null;
  defaultEffort?: string | null;
  requiredCapabilities?: string[];
  defaultWorkspaceMode?: WorkspaceMode;
  permissions?: Partial<RolePermissions>;
}

export type UpdateRolePayload = Partial<CreateRolePayload>;

export interface CreateMemberPayload {
  kind: MemberKind;
  displayName: string;
  roleProfileId: string;
  userId?: string | null;
  preferredRunnerId?: string | null;
  agentOverride?: AgentOverride;
  isActive?: boolean;
}

export interface CreateTaskPayload {
  parentTaskId?: string | null;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  taskType: TaskType;
  priority?: TaskPriority;
  assigneeMemberId?: string | null;
  creatorMemberId?: string;
  reviewerMemberId?: string | null;
  status?: TaskStatus;
  workspaceMode?: WorkspaceMode;
  epicBranch?: string | null;
  requiredLocks?: string[];
  requireFinalGate?: boolean;
  dependsOnTaskIds?: string[];
  capabilityIds?: string[];
  preferredAgentId?: string | null;
  autoAssign?: boolean;
}

export interface RunnerPathInspection {
  ok: boolean;
  localPath: string;
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  detectedEngine: ProjectEngineType;
  hasAgentsMd: boolean;
  agentsMdPreview?: string | null;
  discoveredSkills: DiscoveredLocalSkill[];
  error?: string;
}

export interface QuickSetupProjectPayload {
  slug: string;
  name: string;
  description?: string;
  engineType: ProjectEngineType;
  priority?: number;
  defaultWorkspaceMode?: ProjectWorkspaceMode;
  baseBranch?: string;
  gitRemote?: string;
  runnerId?: string;
  localPath?: string;
  repoKind?: RepoKind;
  projectLocks?: string[];
  syncLocalSkills?: boolean;
  standardizeOnImport?: boolean;
  standardizationMode?: StandardizationMode;
  standardizationOptions?: Partial<ApplyProjectStandardizationBody>;
  orgTemplateSlug?: string | null;
}

export interface CreateUserPayload {
  username: string;
  displayName: string;
  password: string;
  role?: UserRole;
  preset?: "super_admin" | "producer" | "collaborator" | "viewer";
  allProjects?: boolean;
  permissions?: UserPermission[];
  projectAccess?: Array<{
    projectId: string;
    permissionsOverride?: UserPermission[] | null;
  }>;
  mustChangePassword?: boolean;
  isActive?: boolean;
}

export interface UpdateUserPayload {
  username?: string;
  displayName?: string;
  role?: UserRole;
  allProjects?: boolean;
  permissions?: UserPermission[];
  projectAccess?: Array<{
    projectId: string;
    permissionsOverride?: UserPermission[] | null;
  }>;
  isActive?: boolean;
}

export interface WorkflowRunDetailResponse {
  run: WorkflowRun;
  epicTask: Task | null;
  stageTasks: Task[];
  dependencies: TaskDependency[];
  gates: Gate[];
}

export interface DiscussionDetailResponse {
  discussion: Discussion;
  messages: DiscussionMessage[];
  attachments: DiscussionAttachment[];
}

export interface PluginSandboxTokenResponse {
  token: string;
  expiresAt: number;
  unityPreviewUrl: string;
  customPreviewUrl?: string;
}

export interface BlueprintChatSession {
  sessionId: string;
  projectId: string;
  title: string;
  mode: DiscussionMode;
  status: DiscussionStatus;
  capabilityIds: string[];
  preferredAgentId: string | null;
  runnerId: string | null;
  activeRunId: string | null;
  createdAt: number;
  updatedAt: number;
  messages: DiscussionMessage[];
  attachments: DiscussionAttachment[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface UnauthorizedApiEvent {
  path: string;
  status: number;
  code: string;
  message: string;
}

const UNAUTHORIZED_IGNORED_AUTH_PATHS = new Set<string>([
  "/api/auth/login",
  "/api/auth/me",
  "/api/auth/logout",
  "/api/auth/change-password",
  "/api/auth/local-desktop-bootstrap",
]);

interface DesktopAuthRefreshBridge {
  refreshLocalDesktopAuth?: (
    serverUrl?: string,
  ) => Promise<{ ok?: boolean; sessionToken?: string | null } | boolean | void>;
  refreshLocalDesktopSession?: (
    serverUrl?: string,
  ) => Promise<{ ok?: boolean; sessionToken?: string | null } | boolean | void>;
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

function getDesktopAuthRefreshBridge(): DesktopAuthRefreshBridge | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    gsDesktop?: unknown;
    gameStudioDesktop?: unknown;
  };
  const primary = win.gsDesktop;
  if (primary && typeof primary === "object") {
    return primary as DesktopAuthRefreshBridge;
  }
  const legacy = win.gameStudioDesktop;
  if (legacy && typeof legacy === "object") {
    return legacy as DesktopAuthRefreshBridge;
  }
  return null;
}

export function isUnauthorizedApiError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 401 || err.code.toUpperCase() === "UNAUTHORIZED";
  }
  if (err instanceof Error) {
    return /authentication required|unauthorized|http_?401|本机连接凭证已失效/i.test(err.message);
  }
  if (typeof err === "string") {
    return /authentication required|unauthorized|http_?401|本机连接凭证已失效/i.test(err);
  }
  return false;
}

export function formatFriendlyApiError(
  err: unknown,
  fallback = "请求失败，请稍后重试",
): string {
  if (isUnauthorizedApiError(err)) {
    return "本机连接凭证已失效，点击重新连接即可恢复";
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === "string" && err.trim()) {
    return err.trim();
  }
  return fallback;
}

let inFlightDesktopAuthRefresh: Promise<boolean> | null = null;

/**
 * 桌面端/本机回环环境单飞静默续期：
 * - 并发多个 401 仅触发一次续期请求；
 * - 优先调用 Electron 预加载桥 `window.gsDesktop.refreshLocalDesktopAuth` /
 *   `refreshLocalDesktopSession` / `invoke("refresh_local_desktop_session")`，
 *   兼容旧 `window.gameStudioDesktop`，其次回退至 `bootstrapLocalDesktopSession` /
 *   本机 `POST /api/auth/local-desktop-bootstrap`。
 */
export async function trySilentLocalDesktopReauth(): Promise<boolean> {
  if (isLocalAutoAuthPausedForSwitch()) return false;
  const bridge = getDesktopAuthRefreshBridge();
  const hasBridge = Boolean(
    bridge &&
      (typeof bridge.refreshLocalDesktopAuth === "function" ||
        typeof bridge.refreshLocalDesktopSession === "function" ||
        typeof bridge.invoke === "function"),
  );
  const inDesktop = isElectronRuntime() || isDesktopRuntime();
  const inLoopback = isLocalLoopbackServerUrl();
  if (!hasBridge && !inDesktop && !inLoopback) {
    return false;
  }
  if (inFlightDesktopAuthRefresh) {
    return inFlightDesktopAuthRefresh;
  }
  inFlightDesktopAuthRefresh = (async () => {
    try {
      const serverUrl = getServerBaseUrl();
      if (hasBridge && bridge) {
        let res: unknown;
        if (typeof bridge.refreshLocalDesktopAuth === "function") {
          res = await bridge.refreshLocalDesktopAuth(serverUrl || undefined);
        } else if (typeof bridge.refreshLocalDesktopSession === "function") {
          res = await bridge.refreshLocalDesktopSession(serverUrl || undefined);
        } else if (typeof bridge.invoke === "function") {
          res = await bridge.invoke(
            "refresh_local_desktop_session",
            serverUrl ? { serverUrl } : {},
          );
        }
        if (res === false) return false;
        if (res && typeof res === "object") {
          const obj = res as { ok?: unknown; sessionToken?: unknown };
          if (obj.ok === false) return false;
          if (typeof obj.sessionToken === "string" && obj.sessionToken.trim()) {
            setAppSessionToken(obj.sessionToken.trim());
          }
        }
        return true;
      }
      if (inDesktop) {
        const boot = await bootstrapLocalDesktopSession(getServerBaseUrl());
        if (boot && boot.ok && boot.sessionToken) {
          setAppSessionToken(boot.sessionToken);
          return true;
        }
        return false;
      }
      if (inLoopback) {
        const res = await fetch(resolveApiUrl("/api/auth/local-desktop-bootstrap"), {
          method: "POST",
          credentials: "include",
        });
        if (!res.ok) return false;
        const body = (await res.json().catch(() => null)) as {
          sessionToken?: unknown;
        } | null;
        if (typeof body?.sessionToken === "string" && body.sessionToken.trim()) {
          setAppSessionToken(body.sessionToken.trim());
        }
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inFlightDesktopAuthRefresh = null;
    }
  })();
  return inFlightDesktopAuthRefresh;
}

function isAuthBootstrapOrSessionPath(rawPath: string): boolean {
  let pathname = rawPath.split("?")[0] ?? rawPath;
  try {
    if (/^https?:\/\//i.test(rawPath)) {
      pathname = new URL(rawPath).pathname;
    }
  } catch {
    // ignore URL parse error
  }
  return UNAUTHORIZED_IGNORED_AUTH_PATHS.has(pathname);
}

const unauthorizedApiListeners = new Set<(event: UnauthorizedApiEvent) => void>();

/** 订阅运行期业务接口 401 鉴权失效事件（自动排除登录/登出/自检/改密路由） */
export function subscribeUnauthorizedApi(
  listener: (event: UnauthorizedApiEvent) => void,
): () => void {
  unauthorizedApiListeners.add(listener);
  return () => {
    unauthorizedApiListeners.delete(listener);
  };
}

function notifyUnauthorizedApi(
  rawPath: string,
  status: number,
  code: string,
  message: string,
): void {
  if (status !== 401) return;
  let pathname = rawPath.split("?")[0] ?? rawPath;
  try {
    if (/^https?:\/\//i.test(rawPath)) {
      pathname = new URL(rawPath).pathname;
    }
  } catch {
    // ignore URL parse error
  }
  if (UNAUTHORIZED_IGNORED_AUTH_PATHS.has(pathname)) {
    return;
  }
  const ev: UnauthorizedApiEvent = { path: rawPath, status, code, message };
  for (const listener of unauthorizedApiListeners) {
    try {
      listener(ev);
    } catch {
      // ignore subscriber failure
    }
  }
}

function buildAppAuthHeaders(initial?: HeadersInit): Headers {
  const headers = new Headers(initial);
  if (usesAppBearerAuth()) {
    headers.set("X-GameStudio-Client", "app");
    const token = getAppSessionToken();
    if (token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
  const relayToken = getRelayAccessToken();
  if (relayToken && !headers.has("X-Relay-Token")) {
    headers.set("X-Relay-Token", relayToken);
  }
  return headers;
}

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  alreadyRetried = false,
): Promise<T> {
  const headers = buildAppAuthHeaders(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(resolveApiUrl(path), {
    ...init,
    credentials: "include",
    headers,
  });

  if (
    res.status === 401 &&
    !alreadyRetried &&
    !isAuthBootstrapOrSessionPath(path)
  ) {
    const refreshed = await trySilentLocalDesktopReauth();
    if (refreshed) {
      return requestJson<T>(path, init, true);
    }
  }

  const text = await res.text();
  let parsed: unknown = null;
  let jsonParseFailed = false;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
      jsonParseFailed = true;
    }
  }

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = res.statusText || "请求失败";
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.error === "string") {
        code = obj.error;
        if (typeof obj.message === "string") {
          message = obj.message;
        }
      } else if (obj.error && typeof obj.error === "object") {
        const nested = obj.error as Record<string, unknown>;
        if (typeof nested.code === "string") {
          code = nested.code;
        }
        if (typeof nested.message === "string") {
          message = nested.message;
        }
      } else if (typeof obj.message === "string") {
        message = obj.message;
      }
    }
    notifyUnauthorizedApi(path, res.status, code, message);
    throw new ApiError(res.status, code, message);
  }

  if (res.status !== 204 && jsonParseFailed) {
    throw new ApiError(
      502,
      "INVALID_JSON_RESPONSE",
      "服务端返回了非 JSON 响应，请检查连接地址或稍后重试",
    );
  }

  return parsed as T;
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export function userAvatarUrl(
  avatarUrl: string | null | undefined,
): string | null {
  const raw = avatarUrl?.trim();
  if (!raw) return null;
  if (raw.startsWith("data:") || raw.startsWith("blob:")) {
    return raw;
  }
  return resolveMediaUrl(raw);
}

export function artifactThumbnailUrl(artifactId: string): string {
  return resolveMediaUrl(`/api/artifacts/${encodeURIComponent(artifactId)}/thumbnail`);
}

export function artifactRawUrl(artifactId: string): string {
  return resolveMediaUrl(`/api/artifacts/${encodeURIComponent(artifactId)}/raw`);
}

export function artifactSandboxUrl(artifactId: string): string {
  return resolveSandboxUrl(`/sandbox/artifacts/${encodeURIComponent(artifactId)}/`);
}

export type { DispatchAttachment };

export function dispatchAttachmentUrl(
  projectId: string,
  attachmentId: string,
): string {
  return resolveMediaUrl(
    `/api/projects/${encodeURIComponent(projectId)}/dispatch/attachments/${encodeURIComponent(attachmentId)}`,
  );
}

export function discussionAttachmentUrl(
  discussionId: string,
  attachmentId: string,
): string {
  return resolveMediaUrl(
    `/api/discussions/${encodeURIComponent(discussionId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
}

export function blueprintAttachmentUrl(
  projectId: string,
  attachmentId: string,
): string {
  return resolveMediaUrl(
    `/api/projects/${encodeURIComponent(projectId)}/blueprint/chat/attachments/${encodeURIComponent(attachmentId)}`,
  );
}

export function resolvePluginSandboxPreviewUrl(
  serverPreviewUrl: string,
  nonce?: number,
): string {
  const withNonce =
    nonce !== undefined
      ? `${serverPreviewUrl}${serverPreviewUrl.includes("?") ? "&" : "?"}v=${encodeURIComponent(String(nonce))}`
      : serverPreviewUrl;
  return resolveSandboxUrl(withNonce);
}

export function projectLivePreviewUrl(
  projectId: string,
  nonce?: number,
): string {
  const base = `/sandbox/projects/${encodeURIComponent(projectId)}/preview/`;
  return resolveSandboxUrl(nonce !== undefined ? `${base}?v=${nonce}` : base);
}

export function unityPreviewSandboxUrl(
  projectId: string,
  nonce?: number,
  previewToken?: string | null,
): string {
  const base = `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/`;
  const params = new URLSearchParams();
  if (previewToken && previewToken.trim()) {
    params.set("previewToken", previewToken.trim());
  }
  if (nonce !== undefined) {
    params.set("v", String(nonce));
  }
  const qs = params.toString();
  return resolveSandboxUrl(qs ? `${base}?${qs}` : base);
}

export function resolveUnityLiveWsUrl(projectId: string): string {
  return resolveCustomWsUrl(
    `${UNITY_LIVE_WS_PATH}?projectId=${encodeURIComponent(projectId)}`,
  );
}

export function customPluginPreviewSandboxUrl(
  projectId: string,
  pluginId: string,
  nonce?: number,
  previewToken?: string | null,
): string {
  const base = `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/preview/`;
  const params = new URLSearchParams();
  if (previewToken && previewToken.trim()) {
    params.set("previewToken", previewToken.trim());
  }
  if (nonce !== undefined) {
    params.set("v", String(nonce));
  }
  const qs = params.toString();
  return resolveSandboxUrl(qs ? `${base}?${qs}` : base);
}

export interface ClientConnectInfo {
  port: number;
  localUrl: string;
  lanUrls: string[];
  recommendedMobileUrl: string;
  relay?: {
    enabled: boolean;
    state: RelayConnectionState;
    nodeId: string;
    nodeName: string;
    endpointUrl: string | null;
  };
}

export type {
  RelayConnectionState,
  RelayPairingCodeResponse,
  RelayPublicConfig,
  RelayRuntimeStatus,
  GithubReleaseSyncInput,
  GithubReleaseSyncResult,
  UpdateChannel,
  UpdateDistributionStatus,
  UpdateRelayConfigInput,
};

export interface HealthzContinuitySummary {
  activeTasksCount: number;
  runningWorkersCount: number;
  queuedTicketsCount: number;
  mergingTicketsCount: number;
  willAutoResume: boolean;
}

export type ServerRuntimeMode = "repo_dev" | "bundled_desktop" | "standalone";

export interface HealthzStatus {
  status: string;
  serverVersion?: string;
  uptimeSec: number;
  runnersOnline: number;
  serverStartedAt: number;
  loadedWebBuildId: string | null;
  webBuildId: string | null;
  webBuiltAt?: string | null;
  webBuiltAtMs?: number | null;
  buildMismatch: boolean;
  serverCodeStale: boolean;
  serverSourceAhead?: boolean;
  serverDistStale?: boolean;
  webSourceAhead?: boolean;
  webDistChanged?: boolean;
  serverRuntimeMode?: ServerRuntimeMode;
  pendingMigrationsCount: number;
  continuity?: HealthzContinuitySummary;
}

export const api = {
  // --- Auth & Runner Tokens ---
  async login(password: string, username?: string) {
    const isApp = usesAppBearerAuth();
    const res = await requestJson<{
      user: User;
      producerMemberId: string;
      sessionToken?: string;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        password,
        ...(username && username.trim() ? { username: username.trim() } : {}),
        ...(isApp ? { clientMode: "app" as const } : {}),
      }),
    });
    if (res.sessionToken) {
      setAppSessionToken(res.sessionToken);
    }
    return res;
  },

  async logout() {
    try {
      return await requestJson<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
      });
    } finally {
      setAppSessionToken(null);
    }
  },

  getClientConnectInfo() {
    return requestJson<ClientConnectInfo>("/api/client/connect-info");
  },

  // --- Self-Hosted Relay ---
  getRelayConfig() {
    return requestJson<{ config: RelayPublicConfig }>("/api/relay/config");
  },

  updateRelayConfig(patch: UpdateRelayConfigInput) {
    return requestJson<{ config: RelayPublicConfig }>("/api/relay/config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  rotateRelayClientToken() {
    return requestJson<{ config: RelayPublicConfig }>("/api/relay/rotate-token", {
      method: "POST",
      body: "{}",
    });
  },

  reconnectRelay() {
    return requestJson<{ status: RelayRuntimeStatus }>("/api/relay/reconnect", {
      method: "POST",
      body: "{}",
    });
  },

  createRelayPairingCode() {
    return requestJson<RelayPairingCodeResponse>("/api/relay/pairing-code", {
      method: "POST",
      body: "{}",
    });
  },

  async redeemRelayPairingCode(
    relayUrl: string,
    code: string,
    allowInsecureLan = false,
  ): Promise<{
    nodeId: string;
    nodeName: string;
    relayToken: string;
    endpointUrl: string;
    normalizedRelayUrl: string;
  }> {
    const check = validateRelayUrl(relayUrl, { allowInsecureLan });
    if (!check.ok) {
      throw new ApiError(400, check.code, check.message);
    }
    const res = await fetch(`${check.normalizedUrl}/relay/pair/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim() }),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text || "{}") as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    if (!res.ok) {
      throw new ApiError(
        res.status,
        typeof parsed.error === "string" ? parsed.error : `HTTP_${res.status}`,
        typeof parsed.message === "string"
          ? parsed.message
          : "兑换配对码失败，请确认中转服务器地址与配对码",
      );
    }
    return {
      nodeId: String(parsed.nodeId ?? ""),
      nodeName: String(parsed.nodeName ?? ""),
      relayToken: String(parsed.relayToken ?? ""),
      endpointUrl: String(parsed.endpointUrl ?? ""),
      normalizedRelayUrl: check.normalizedUrl,
    };
  },

  me() {
    return requestJson<AuthMeResponse>("/api/auth/me");
  },

  updateMe(patch: {
    username?: string;
    displayName?: string;
    roleTitle?: string | null;
    avatarId?: UserAvatarPresetId | null;
    avatarTone?: AvatarToneId | null;
  }) {
    return requestJson<{ user: User; producerMemberId: string; memberId?: string }>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async uploadMyAvatar(
    file: File,
  ): Promise<{ user: User; producerMemberId: string }> {
    const fd = new FormData();
    fd.append("file", file, file.name || "avatar.png");
    const res = await fetch(resolveApiUrl("/api/auth/me/avatar"), {
      method: "POST",
      credentials: "include",
      headers: buildAppAuthHeaders(),
      body: fd,
    });
    const body = (await res.json().catch(() => ({}))) as {
      user?: User;
      producerMemberId?: string;
      message?: string;
      error?: { code?: string; message?: string };
    };
    if (!res.ok || !body.user) {
      notifyUnauthorizedApi(
        "/api/auth/me/avatar",
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传头像失败",
      );
      throw new ApiError(
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传头像失败",
      );
    }
    return {
      user: body.user,
      producerMemberId: body.producerMemberId ?? "",
    };
  },

  resetMyAvatar() {
    return requestJson<{ user: User; producerMemberId: string }>(
      "/api/auth/me/avatar",
      {
        method: "DELETE",
      },
    );
  },

  changeOwnPassword(currentPassword: string | undefined, newPassword: string) {
    const payload =
      currentPassword !== undefined && currentPassword !== ""
        ? { currentPassword, newPassword }
        : { newPassword };
    return requestJson<{ ok: boolean; user: User }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  changePassword(currentPassword: string | undefined, newPassword: string) {
    return this.changeOwnPassword(currentPassword, newPassword);
  },

  // --- Users & RBAC ---
  listUsers() {
    return requestJson<{ users: User[] }>("/api/users");
  },

  createUser(payload: CreateUserPayload) {
    return requestJson<{ user: User }>("/api/users", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateUser(id: string, patch: UpdateUserPayload) {
    return requestJson<{ user: User }>(`/api/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  resetUserPassword(
    id: string,
    newPassword: string,
    mustChangePassword = true,
  ) {
    return requestJson<{ ok: boolean; user: User }>(
      `/api/users/${encodeURIComponent(id)}/reset-password`,
      {
        method: "POST",
        body: JSON.stringify({ newPassword, mustChangePassword }),
      },
    );
  },

  deleteUser(id: string) {
    return requestJson<{ ok: boolean }>(`/api/users/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listRunnerTokens() {
    return requestJson<{ tokens: RunnerTokenInfo[] }>("/api/runner-tokens");
  },

  createRunnerToken(name: string) {
    return requestJson<CreatedRunnerToken>("/api/runner-tokens", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  revokeRunnerToken(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/runner-tokens/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  // --- Projects ---
  listProjects() {
    return requestJson<{ projects: Project[] }>("/api/projects");
  },

  createProject(payload: CreateProjectPayload) {
    return requestJson<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  quickSetupProject(payload: QuickSetupProjectPayload) {
    return requestJson<{
      project: Project;
      binding: RunnerProjectBinding | null;
      syncedSkills: Skill[];
      syncWarning: string | null;
      standardization: StandardizationApplyResult | null;
    }>("/api/projects/quick-setup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  browseWorkspaceDirectories(params?: {
    path?: string;
    showHidden?: boolean;
  }) {
    const qs = new URLSearchParams();
    if (params?.path?.trim()) {
      qs.set("path", params.path.trim());
    }
    if (params?.showHidden) {
      qs.set("showHidden", "true");
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<BrowseWorkspaceDirsResponse>(
      `/api/filesystem/directories${suffix}`,
    );
  },

  createWorkspaceDirectory(payload: { parentPath: string; name: string }) {
    return requestJson<{ path: string; name: string }>(
      "/api/filesystem/directories",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  bindProjectWorkspace(
    projectId: string,
    payload: {
      localPath: string;
      standardize?: boolean;
      standardizationMode?: StandardizationMode;
    },
  ) {
    return requestJson<{
      thread: ProjectDispatchThread;
      audit: ProjectStructureAudit;
      standardization: StandardizationApplyResult | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/workspace`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  previewProjectStandardization(payload: {
    localPath: string;
    projectName?: string;
    engineType?: ProjectEngineType;
    mode?: StandardizationMode;
  }) {
    return requestJson<{
      inspection: RunnerPathInspection;
      audit: ProjectStructureAudit;
      existingProjects?: Array<{ id: string; name: string; slug: string }>;
    }>("/api/projects/standardization/preview", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getProjectStandardization(projectId: string) {
    return requestJson<{ audit: ProjectStructureAudit }>(
      `/api/projects/${encodeURIComponent(projectId)}/standardization`,
    );
  },

  applyProjectStandardization(
    projectId: string,
    payload: Partial<ApplyProjectStandardizationBody>,
  ) {
    return requestJson<{ result: StandardizationApplyResult }>(
      `/api/projects/${encodeURIComponent(projectId)}/standardization/apply`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  rollbackProjectStandardization(projectId: string, runId: string) {
    return requestJson<{ result: StandardizationRollbackResult }>(
      `/api/projects/${encodeURIComponent(projectId)}/standardization/rollback`,
      {
        method: "POST",
        body: JSON.stringify({ runId }),
      },
    );
  },

  syncLocalSkills(
    projectId: string,
    payload: { runnerId?: string; localPath?: string } = {},
  ) {
    return requestJson<{
      runnerId: string;
      inspection: RunnerPathInspection;
      createdCount: number;
      updatedCount: number;
      skills: Skill[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/sync-local-skills`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getProject(id: string) {
    return requestJson<{ project: Project; bindings: RunnerProjectBinding[] }>(
      `/api/projects/${encodeURIComponent(id)}`,
    );
  },

  updateProject(id: string, patch: UpdateProjectPayload) {
    return requestJson<{ project: Project }>(
      `/api/projects/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  setProjectStatus(id: string, status: ProjectStatus) {
    return requestJson<{ project: Project }>(
      `/api/projects/${encodeURIComponent(id)}/status`,
      {
        method: "POST",
        body: JSON.stringify({ status }),
      },
    );
  },

  deleteProject(id: string) {
    return requestJson<{
      deleted: boolean;
      project: Project;
      backupPath: string;
    }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listBindings(projectId: string) {
    return requestJson<{ bindings: RunnerProjectBinding[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/bindings`,
    );
  },

  upsertBinding(projectId: string, payload: UpsertBindingPayload) {
    return requestJson<{ binding: RunnerProjectBinding }>(
      `/api/projects/${encodeURIComponent(projectId)}/bindings`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  listProjectMembers(projectId: string) {
    return requestJson<{ members: ProjectMemberWithProfile[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members`,
    );
  },

  assignProjectMember(projectId: string, payload: AssignProjectMemberPayload) {
    return requestJson<{ projectMember: ProjectMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/members`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  // --- Catalog ---
  listSkills(projectId?: string) {
    return requestJson<{ skills: Skill[] }>(
      `/api/skills${buildQuery({ projectId })}`,
    );
  },

  getSkillDetail(skillId: string) {
    return requestJson<SkillDetailResponse>(
      `/api/skills/${encodeURIComponent(skillId)}/detail`,
    );
  },

  listSkillsReadiness(projectId?: string) {
    return requestJson<{ items: SkillReadinessReport[] }>(
      `/api/skills/readiness${buildQuery({ projectId })}`,
    );
  },

  getCapabilityDoctor(slug?: string) {
    return requestJson<CapabilityDoctorReport>(
      `/api/capabilities/doctor${buildQuery({ slug })}`,
    );
  },

  runCapabilityAction(slug: string, payload: CapabilityRunRequest) {
    return requestJson<{ result: CapabilityRunResult }>(
      `/api/capabilities/${encodeURIComponent(slug)}/run`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  setSkillStatus(skillId: string, status: SkillStatus) {
    return requestJson<{ skill: Skill }>(
      `/api/skills/${encodeURIComponent(skillId)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );
  },

  createSkill(payload: CreateSkillPayload) {
    return requestJson<{ skill: Skill }>("/api/skills", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateSkill(id: string, patch: UpdateSkillPayload) {
    return requestJson<{ skill: Skill }>(
      `/api/skills/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  promoteSkill(id: string) {
    return requestJson<{ skill: Skill }>(
      `/api/skills/${encodeURIComponent(id)}/promote`,
      { method: "POST" },
    );
  },

  deleteSkill(id: string) {
    return requestJson<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listRoles() {
    return requestJson<{ roles: RoleProfile[] }>("/api/roles");
  },

  createRole(payload: CreateRolePayload) {
    return requestJson<{ role: RoleProfile }>("/api/roles", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateRole(id: string, patch: UpdateRolePayload) {
    return requestJson<{ role: RoleProfile }>(
      `/api/roles/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  listMembers() {
    return requestJson<{ members: Member[] }>("/api/members");
  },

  createMember(payload: CreateMemberPayload) {
    return requestJson<{ member: Member }>("/api/members", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listRunners() {
    return requestJson<{ runners: Runner[] }>("/api/runners");
  },

  getRunner(id: string) {
    return requestJson<{ runner: Runner }>(
      `/api/runners/${encodeURIComponent(id)}`,
    );
  },

  inspectRunnerPath(runnerId: string, localPath: string, scanSkills = true) {
    return requestJson<{ inspection: RunnerPathInspection }>(
      `/api/runners/${encodeURIComponent(runnerId)}/inspect-path`,
      {
        method: "POST",
        body: JSON.stringify({ localPath, scanSkills }),
      },
    );
  },

  listLocks(runnerId?: string) {
    return requestJson<LockSnapshot>(`/api/locks${buildQuery({ runnerId })}`);
  },

  forceReleaseLock(payload: {
    lockKey?: string;
    runnerId?: string;
    scope?: LockScope;
    resourceName?: string;
    projectId?: string;
    reason?: string;
  }) {
    return requestJson<{
      ok: boolean;
      lockKey: string;
      grantedNextRunIds: string[];
    }>("/api/locks/force-release", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  // --- Tasks & Chats ---
  listTasks(
    projectId: string,
    opts?: { status?: TaskStatus; parentTaskId?: string | null },
  ) {
    const parentTaskId =
      opts?.parentTaskId === null ? "null" : opts?.parentTaskId;
    return requestJson<{ tasks: Task[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tasks${buildQuery({
        status: opts?.status,
        parentTaskId,
      })}`,
    );
  },

  getProjectDag(projectId: string) {
    return requestJson<{ tasks: Task[]; dependencies: TaskDependency[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/dag`,
    );
  },

  createTask(projectId: string, payload: CreateTaskPayload) {
    return requestJson<{ task: Task }>(
      `/api/projects/${encodeURIComponent(projectId)}/tasks`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  getTaskDetail(taskId: string) {
    return requestJson<TaskDetailResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}`,
    );
  },

  addDependency(
    taskId: string,
    dependsOnTaskId: string,
    condition: TaskDependencyCondition = "done",
  ) {
    return requestJson<{ dependency: TaskDependency }>(
      `/api/tasks/${encodeURIComponent(taskId)}/dependencies`,
      {
        method: "POST",
        body: JSON.stringify({ dependsOnTaskId, condition }),
      },
    );
  },

  cancelTask(taskId: string) {
    return requestJson<{
      task: Task;
      cancelledTaskIds: string[];
      cancelledRunIds: string[];
    }>(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
    });
  },

  dispatchTasks() {
    return requestJson<{ dispatchedRunIds: string[] }>("/api/tasks/dispatch", {
      method: "POST",
    });
  },

  listTaskMessages(
    taskId: string,
    opts?: {
      kind?: ConversationKind;
      cursor?: string;
      limit?: number;
      direction?: "asc" | "desc";
    },
  ) {
    return requestJson<TaskMessagesResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/messages${buildQuery({
        kind: opts?.kind,
        cursor: opts?.cursor,
        limit: opts?.limit,
        direction: opts?.direction,
      })}`,
    );
  },

  sendTaskChat(
    taskId: string,
    payload: { messageMd: string; mode: RunMessageMode; memberId?: string },
  ) {
    return requestJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      mode: RunMessageMode;
      runId: string | null;
      message: Message;
    }>(`/api/tasks/${encodeURIComponent(taskId)}/chat`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listGlobalChats(projectId?: string) {
    return requestJson<{ chats: GlobalChatItem[] }>(
      `/api/chats${buildQuery({ projectId })}`,
    );
  },

  replyToMessage(
    messageId: string,
    payload: { replyMd: string; artifactIds?: string[]; memberId?: string },
  ) {
    return requestJson<{ replyMessage: Message; wokeRunId: string | null }>(
      `/api/messages/${encodeURIComponent(messageId)}/reply`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  // --- Inbox & Artifacts ---
  getInbox(projectId?: string) {
    return requestJson<{
      blockers: BlockerInboxItem[];
      gates: GateInboxItem[];
    }>(`/api/inbox${buildQuery({ projectId })}`);
  },

  resolveBlocker(
    blockerId: string,
    payload: { resolutionNote?: string; resolvedByMemberId?: string },
  ) {
    return requestJson<{
      blocker: Blocker;
      task: Task;
      wakeRunId: string | null;
    }>(`/api/blockers/${encodeURIComponent(blockerId)}/resolve`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  decideGate(
    gateId: string,
    payload: {
      decision: "approved" | "changes_requested" | "rejected";
      comment?: string;
      responsePayload?: Record<string, unknown> | null;
    },
  ) {
    return requestJson<{
      gate: Gate;
      task: Task;
      wakeRunId: string | null;
      createdFinalGate: Gate | null;
      blocker: Blocker | null;
    }>(`/api/gates/${encodeURIComponent(gateId)}/decide`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getInboxReadState() {
    return requestJson<{ readState: InboxReadState }>("/api/inbox/read-state");
  },

  markAllInboxRead(input: { projectId?: string; upToTs?: number } = {}) {
    return requestJson<{
      ok: true;
      updatedDeliveriesCount: number;
      scopeKey: string;
      readAllBeforeTs: number;
      clearedUnreadOverrides: number;
      readState: InboxReadState;
    }>("/api/inbox/mark-all-read", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  setInboxItemReadState(
    itemKey: string,
    input: { state: InboxItemReadStateValue; projectId?: string | null },
  ) {
    return requestJson<{
      ok: true;
      itemKey: string;
      state: InboxItemReadStateValue;
      updatedAt: number;
      readState: InboxReadState;
    }>(`/api/inbox/items/${encodeURIComponent(itemKey)}/read-state`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getArtifactMeta(artifactId: string) {
    return requestJson<{ artifact: ArtifactRecord }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}`,
    );
  },

  async getArtifactRawText(artifactId: string): Promise<string> {
    const res = await fetch(artifactRawUrl(artifactId), {
      credentials: "include",
      headers: buildAppAuthHeaders(),
    });
    if (!res.ok) {
      notifyUnauthorizedApi(
        `/api/artifacts/${encodeURIComponent(artifactId)}`,
        res.status,
        `HTTP_${res.status}`,
        "无法读取产物内容",
      );
      throw new ApiError(res.status, `HTTP_${res.status}`, "无法读取产物内容");
    }
    return res.text();
  },

  // --- Workflows ---
  listWorkflowTemplates(projectId?: string) {
    return requestJson<{ templates: WorkflowTemplate[] }>(
      `/api/workflows/templates${buildQuery({ projectId })}`,
    );
  },

  createWorkflowTemplate(payload: {
    slug: string;
    name: string;
    description?: string;
    category?: CapabilityCategory;
    scope?: SkillScope;
    projectId?: string | null;
    stages: WorkflowStageDef[];
  }) {
    return requestJson<{ template: WorkflowTemplate }>(
      "/api/workflows/templates",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateWorkflowTemplate(
    id: string,
    patch: Partial<{
      slug: string;
      name: string;
      description: string;
      category: CapabilityCategory;
      stages: WorkflowStageDef[];
    }>,
  ) {
    return requestJson<{ template: WorkflowTemplate }>(
      `/api/workflows/templates/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  deleteWorkflowTemplate(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/workflows/templates/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  listWorkflowRuns(projectId?: string) {
    return requestJson<{ runs: WorkflowRun[] }>(
      `/api/workflows/runs${buildQuery({ projectId })}`,
    );
  },

  getWorkflowRun(id: string) {
    return requestJson<WorkflowRunDetailResponse>(
      `/api/workflows/runs/${encodeURIComponent(id)}`,
    );
  },

  startWorkflowRun(payload: {
    templateId?: string;
    templateName?: string;
    customStages?: WorkflowStageDef[];
    projectId: string;
    title: string;
    goalMd?: string;
    priority?: TaskPriority;
    sourceDiscussionId?: string | null;
  }) {
    return requestJson<{
      workflowRun: WorkflowRun;
      epicTask: Task;
      stageTasks: Task[];
      dependencies: TaskDependency[];
    }>("/api/workflows/runs", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  // --- Discussions ---
  listDiscussions(projectId?: string, status?: DiscussionStatus) {
    return requestJson<{ discussions: Discussion[] }>(
      `/api/discussions${buildQuery({ projectId, status })}`,
    );
  },

  createDiscussion(payload: {
    projectId?: string | null;
    title: string;
    topicMd?: string;
    mode?: DiscussionMode;
    capabilityIds?: string[];
    preferredAgentId?: string | null;
    runnerId?: string | null;
  }) {
    return requestJson<{ discussion: Discussion }>("/api/discussions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getDiscussion(id: string) {
    return requestJson<DiscussionDetailResponse>(
      `/api/discussions/${encodeURIComponent(id)}`,
    );
  },

  updateDiscussion(
    id: string,
    patch: Partial<{
      title: string;
      topicMd: string;
      summaryMd: string;
      mode: DiscussionMode;
      status: DiscussionStatus;
      capabilityIds: string[];
      preferredAgentId: string | null;
      runnerId: string | null;
    }>,
  ) {
    return requestJson<{ discussion: Discussion }>(
      `/api/discussions/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  deleteDiscussion(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/discussions/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  async uploadDiscussionAttachment(
    discussionId: string,
    file: File,
  ): Promise<DiscussionAttachment> {
    const fd = new FormData();
    fd.append("file", file, file.name);
    const res = await fetch(
      resolveApiUrl(`/api/discussions/${encodeURIComponent(discussionId)}/attachments`),
      {
        method: "POST",
        credentials: "include",
        headers: buildAppAuthHeaders(),
        body: fd,
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      attachment?: DiscussionAttachment;
      message?: string;
    };
    if (!res.ok || !body.attachment) {
      notifyUnauthorizedApi(
        `/api/discussions/${encodeURIComponent(discussionId)}/attachments`,
        res.status,
        `HTTP_${res.status}`,
        body.message || "上传附件失败",
      );
      throw new ApiError(
        res.status,
        `HTTP_${res.status}`,
        body.message || "上传附件失败",
      );
    }
    return body.attachment;
  },

  sendDiscussionMessage(
    discussionId: string,
    payload: {
      bodyMd: string;
      attachmentIds?: string[];
      capabilityIds?: string[];
      preferredAgentId?: string | null;
      mode?: DiscussionMode;
      runnerId?: string | null;
    },
  ) {
    return requestJson<{
      discussion: Discussion;
      humanMessage: DiscussionMessage;
      dispatched: boolean;
      runId: string | null;
      warning: string | null;
    }>(`/api/discussions/${encodeURIComponent(discussionId)}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  cancelDiscussionRun(discussionId: string) {
    return requestJson<{ ok: boolean; discussion: Discussion }>(
      `/api/discussions/${encodeURIComponent(discussionId)}/cancel`,
      { method: "POST" },
    );
  },

  promoteDiscussionToTask(
    discussionId: string,
    payload: {
      projectId?: string;
      title?: string;
      description?: string;
      taskType?: TaskType;
      priority?: TaskPriority;
      requireFinalGate?: boolean;
      capabilityIds?: string[];
      preferredAgentId?: string | null;
    },
  ) {
    return requestJson<{ discussion: Discussion; task: Task }>(
      `/api/discussions/${encodeURIComponent(discussionId)}/promote-task`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  promoteDiscussionToWorkflow(
    discussionId: string,
    payload: {
      projectId?: string;
      templateId?: string;
      customStages?: WorkflowStageDef[];
      title?: string;
      goalMd?: string;
      priority?: TaskPriority;
    },
  ) {
    return requestJson<{
      discussion: Discussion;
      workflowRun: WorkflowRun;
      epicTask: Task;
      stageTasks: Task[];
    }>(
      `/api/discussions/${encodeURIComponent(discussionId)}/promote-workflow`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  saveDiscussionAsCapability(
    discussionId: string,
    payload: {
      slug: string;
      name: string;
      description?: string;
      scope?: SkillScope;
      projectId?: string | null;
      category?: CapabilityCategory;
      requiredLocks?: string[];
      contentMd?: string;
    },
  ) {
    return requestJson<{ skill: Skill }>(
      `/api/discussions/${encodeURIComponent(discussionId)}/save-capability`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  createProjectFromIdea(payload: CreateProjectFromIdeaPayload) {
    return requestJson<CreateProjectFromIdeaResponse>(
      "/api/projects/create-from-idea",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  listProjectArtifacts(projectId: string) {
    return requestJson<ProjectArtifactsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/artifacts`,
    );
  },

  getProjectBlueprint(projectId: string) {
    return requestJson<{ blueprint: ProjectBlueprint; chat?: BlueprintChatSession }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint`,
    );
  },

  getBlueprintChat(projectId: string) {
    return requestJson<{ blueprint: ProjectBlueprint; chat: BlueprintChatSession }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint/chat`,
    );
  },

  updateBlueprintChat(
    projectId: string,
    patch: Partial<{
      mode: DiscussionMode;
      capabilityIds: string[];
      preferredAgentId: string | null;
      runnerId: string | null;
    }>,
  ) {
    return requestJson<{ blueprint: ProjectBlueprint; chat: BlueprintChatSession }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint/chat`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  async uploadBlueprintAttachment(
    projectId: string,
    file: File,
  ): Promise<DiscussionAttachment> {
    const fd = new FormData();
    fd.append("file", file, file.name);
    const endpoint = `/api/projects/${encodeURIComponent(projectId)}/blueprint/chat/attachments`;
    const res = await fetch(resolveApiUrl(endpoint), {
      method: "POST",
      credentials: "include",
      headers: buildAppAuthHeaders(),
      body: fd,
    });
    const body = (await res.json().catch(() => ({}))) as {
      attachment?: DiscussionAttachment;
      message?: string;
    };
    if (!res.ok || !body.attachment) {
      notifyUnauthorizedApi(
        endpoint,
        res.status,
        `HTTP_${res.status}`,
        body.message || "上传附件失败",
      );
      throw new ApiError(
        res.status,
        `HTTP_${res.status}`,
        body.message || "上传附件失败",
      );
    }
    return body.attachment;
  },

  sendBlueprintChatMessage(
    projectId: string,
    payload: {
      bodyMd: string;
      attachmentIds?: string[];
      capabilityIds?: string[];
      preferredAgentId?: string | null;
      mode?: DiscussionMode;
      runnerId?: string | null;
    },
  ) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      chat: BlueprintChatSession;
      humanMessage: DiscussionMessage;
      dispatched: boolean;
      runId: string | null;
      warning: string | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/blueprint/chat/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  cancelBlueprintRun(projectId: string) {
    return requestJson<{
      ok: boolean;
      blueprint: ProjectBlueprint;
      chat: BlueprintChatSession;
    }>(`/api/projects/${encodeURIComponent(projectId)}/blueprint/chat/cancel`, {
      method: "POST",
    });
  },

  updateProjectBlueprint(
    projectId: string,
    patch: Partial<{
      stage: BlueprintStage;
      ideaMd: string;
      conceptDocMd: string;
      techDocMd: string;
      artDocMd: string;
      gameplayDocMd: string;
      qaDocMd: string;
      plannedTasks: PlannedTaskItem[];
      discussionId: string | null;
    }>,
  ) {
    return requestJson<{ blueprint: ProjectBlueprint }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  researchBlueprintConcept(
    projectId: string,
    payload: { idea?: string; runnerId?: string | null } = {},
  ) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      humanMessage: DiscussionMessage;
      dispatched: boolean;
      warning: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint/research-concept`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  generateBlueprintSpecs(
    projectId: string,
    payload: {
      target?: "all" | "tech" | "art" | "gameplay" | "qa";
      customNote?: string;
      runnerId?: string | null;
    } = {},
  ) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      humanMessage: DiscussionMessage;
      dispatched: boolean;
      warning: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint/generate-specs`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  generateBlueprintTasks(
    projectId: string,
    payload: { customNote?: string; runnerId?: string | null } = {},
  ) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      humanMessage: DiscussionMessage;
      dispatched: boolean;
      warning: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/blueprint/generate-tasks`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  launchBlueprintExecution(projectId: string) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      workflowRun: WorkflowRun;
      epicTask: Task;
      stageTasks: Task[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/blueprint/launch`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  reviseBlueprintMidFlight(
    projectId: string,
    payload: {
      targetDoc: BlueprintDocKey;
      note: string;
      updatedDocMd?: string;
      createRevisionTask?: boolean;
      notifyActiveRuns?: "none" | "queue" | "interrupt";
    },
  ) {
    return requestJson<{
      blueprint: ProjectBlueprint;
      revision: BlueprintRevisionEntry;
      createdTask: Task | null;
      notifiedRunIds: string[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/blueprint/revise`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getHealthz() {
    return requestJson<HealthzStatus>("/healthz");
  },

  getUpdateStatus(channel: UpdateChannel = "stable") {
    return requestJson<UpdateDistributionStatus>(
      `/api/updates/status?channel=${encodeURIComponent(channel)}`,
    );
  },

  rollbackUpdateSlot(payload: { channel: UpdateChannel; releaseId: string }) {
    return requestJson<UpdateDistributionStatus>("/api/updates/rollback", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  syncUpdatesFromGithub(payload: Partial<GithubReleaseSyncInput> = {}) {
    return requestJson<{
      sync: GithubReleaseSyncResult;
      status: UpdateDistributionStatus;
    }>("/api/updates/sync-github", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  announceServerRestart(reason = "desktop_local_restart") {
    return requestJson<{
      ok: boolean;
      announcedAt: number;
      serverStartedAt?: number;
      continuity?: HealthzContinuitySummary;
    }>("/api/updates/announce-restart", {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  restartServer(
    reason = "update_apply",
    options?: { mode?: "immediate" | "drain"; drainTimeoutMs?: number },
  ) {
    return requestJson<{
      ok: boolean;
      mode: "daemon_restart" | "self_respawn" | "unsupported";
      restartStrategy?: "immediate" | "drain";
      drained?: boolean;
      remainingRunning?: number;
      remainingMerging?: number;
      scheduledAt: number;
      serverStartedAt?: number;
      serverVersion: string;
      continuity?: HealthzContinuitySummary;
      message: string;
    }>("/api/updates/restart-server", {
      method: "POST",
      body: JSON.stringify({
        reason,
        ...(options?.mode ? { mode: options.mode } : {}),
        ...(typeof options?.drainTimeoutMs === "number"
          ? { drainTimeoutMs: options.drainTimeoutMs }
          : {}),
      }),
    });
  },

  selfRebuildAndRestart(options?: {
    reason?: string;
    mode?: "immediate" | "drain";
    drainTimeoutMs?: number;
  }) {
    return requestJson<{
      ok: boolean;
      phase: "restarting" | "build_failed" | "restart_unsupported";
      mode?: "daemon_restart" | "self_respawn" | "unsupported";
      restartStrategy?: "immediate" | "drain";
      drained?: boolean;
      buildOutput?: string;
      durationMs?: number;
      serverStartedAt?: number;
      serverVersion?: string;
      continuity?: HealthzContinuitySummary;
      message: string;
    }>("/api/updates/self-rebuild-and-restart", {
      method: "POST",
      body: JSON.stringify({
        reason: options?.reason ?? "self_rebuild_and_restart",
        ...(options?.mode ? { mode: options.mode } : {}),
        ...(typeof options?.drainTimeoutMs === "number"
          ? { drainTimeoutMs: options.drainTimeoutMs }
          : {}),
      }),
    });
  },

  getRuntimeStatus(
    refresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" },
  ) {
    const params = new URLSearchParams();
    if (refresh) params.set("refresh", "1");
    if (options?.includeUnselected) params.set("includeUnselected", "1");
    if (options?.scope) params.set("scope", options.scope);
    const qs = params.toString();
    return requestJson<{ status: RuntimeStatus }>(
      `/api/runtime/status${qs ? `?${qs}` : ""}`,
    );
  },

  getRuntimeProviders(
    refresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" },
  ) {
    const params = new URLSearchParams();
    if (refresh) params.set("refresh", "1");
    if (options?.includeUnselected) params.set("includeUnselected", "1");
    if (options?.scope) params.set("scope", options.scope);
    const qs = params.toString();
    return requestJson<{
      driverName: string;
      providers: DiscoveredProviderInfo[];
    }>(`/api/runtime/providers${qs ? `?${qs}` : ""}`);
  },

  getModelCatalog(
    refresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" },
  ) {
    const params = new URLSearchParams();
    if (refresh) params.set("refresh", "1");
    if (options?.includeUnselected) params.set("includeUnselected", "1");
    if (options?.scope) params.set("scope", options.scope);
    const qs = params.toString();
    return requestJson<EffectiveModelCatalogResponse>(
      `/api/runtime/model-catalog${qs ? `?${qs}` : ""}`,
    );
  },

  patchModelCatalog(body: {
    overrides?: Record<string, ModelCatalogOverride | null>;
    replaceAll?: boolean;
  }) {
    return requestJson<EffectiveModelCatalogResponse>(
      "/api/runtime/model-catalog",
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
  },

  simulateDispatch(body: SimulateDispatchPayload) {
    return requestJson<{ decision: DispatchDecisionRecord }>(
      "/api/studio/dispatch/simulate",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  getSystemFonts(refresh = false) {
    const query = refresh ? "?refresh=1" : "";
    return requestJson<SystemFontsResponse>(`/api/system/fonts${query}`);
  },

  getSubscriptionUsage(refresh = false) {
    const query = refresh ? "?refresh=1" : "";
    return requestJson<{ usage: SubscriptionUsageSummary }>(
      `/api/runtime/usage${query}`,
    );
  },

  getQuotaCooldowns() {
    return requestJson<{ cooldowns: QuotaPoolCooldown[] }>(
      "/api/runtime/quota-cooldowns",
    );
  },

  clearQuotaCooldown(poolKey: string) {
    return requestJson<{ cleared: boolean; cooldowns: QuotaPoolCooldown[] }>(
      `/api/runtime/quota-cooldowns/${encodeURIComponent(poolKey)}`,
      { method: "DELETE" },
    );
  },

  updateSubscriptionQuotaConfig(
    providerId: string,
    patch: UpdateSubscriptionQuotaConfigInput,
  ) {
    return requestJson<{ usage: SubscriptionUsageSummary }>(
      `/api/runtime/usage/providers/${encodeURIComponent(providerId)}`,
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
    );
  },

  getSchedulingTickets(projectId: string) {
    return requestJson<{
      tickets: SchedulingTicket[];
      mergeQueue: MergeQueueItem[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets`);
  },

  approveTicketMerge(projectId: string, ticketId: string) {
    return requestJson<{ mergeItem: MergeQueueItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/merge/approve`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  discardTicketMerge(projectId: string, ticketId: string) {
    return requestJson<{ mergeItem: MergeQueueItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/merge/discard`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  retrySchedulingTicket(projectId: string, ticketId: string) {
    return requestJson<{ ticket: SchedulingTicket }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/retry`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  getTicketInteractions(projectId: string, ticketId: string) {
    return requestJson<{ interactions: SchedulingInteraction[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/interactions`,
    );
  },

  manualHandoffTicket(
    projectId: string,
    ticketId: string,
    payload: Partial<
      Pick<
        ManualHandoffRequest,
        "mode" | "providerId" | "modelId" | "modelEffort" | "note"
      >
    >,
  ) {
    return requestJson<{
      ticket: SchedulingTicket;
      switchMode?: ModelSwitchMode | null;
      sessionPreserved?: boolean;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/handoff`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateTicketDependencies(
    projectId: string,
    ticketId: string,
    body: UpdateTicketDependenciesRequest,
  ) {
    return requestJson<{ ticket: SchedulingTicket }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/dependencies`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
  },

  forceReleaseTicketDependencies(
    projectId: string,
    ticketId: string,
    body?: Partial<ForceReleaseDependenciesRequest>,
  ) {
    return requestJson<{ ticket: SchedulingTicket }>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/dependencies/force-release`,
      {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      },
    );
  },

  getStudioSettings() {
    return requestJson<{ settings: StudioSettings }>("/api/studio/settings");
  },

  updateStudioSettings(
    patch: Partial<{
      dispatcherAgent: string;
      dispatcherModel: string;
      dispatcherEffort: string;
      workerAgent: string;
      workerModel: string;
      workerEffort: string;
      outputLanguage: OutputLanguage;
      trustLevel: TrustLevel;
      maxAutoHealRounds: number;
      fastPathEnabled: boolean;
      tierT1Model: string;
      tierT2Model: string;
      tierT3Model: string;
      dailyBudgetUsd: number;
      workerStallTimeoutSec: number;
      evolutionMode: "off" | "approval_required" | "auto_project";
      maxConcurrentWorkers: number;
      mergeAutoL0: boolean;
      mergeStrategy: "no_ff" | "squash";
      taskRouting: TaskTypeRoutingConfig;
      modelFallbackPolicy: Partial<ModelFallbackPolicy>;
      dispatchSchemaVersion: 1 | 2 | 3;
      dispatchPreset: DispatchPreset;
      modelCatalogOverrides: ModelCatalogOverrides;
      capabilityPools: CapabilityPoolsConfig;
      activityRouting: ActivityRoutingConfig;
      modelPool: ModelPoolConfig;
      orgSettings: Partial<{
        featureFlags: Partial<OrgFeatureFlags>;
        defaultNewProjectOrgTemplateSlug: string;
        autoCreateItemForL1Tickets: boolean;
        maxOrgDepth: number;
        maxBots: number;
        directorDailyDigestEnabled: boolean;
        directorDailyDigestHour: number;
        memorySweepIntervalHours: number;
        memoryCompactionIntervalDays: number;
        exportMemoryMirrorToWorkspace: boolean;
        guardrails: Partial<OrgGuardrailConfig>;
      }>;
    }>,
  ) {
    return requestJson<{
      settings: StudioSettings;
      pendingCoordinatorSwitches?: PendingCoordinatorSwitch[];
    }>("/api/studio/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  getDispatchOverview() {
    return requestJson<DispatchOverview>("/api/dispatch/overview");
  },

  getGlobalDispatchBoard(query: Partial<StudioGlobalBoardQuery> = {}) {
    const params = new URLSearchParams();
    if (query.projectId) {
      params.set("projectId", query.projectId);
    }
    if (query.status) {
      params.set("status", query.status);
    }
    if (query.memberFilter) {
      params.set("memberFilter", query.memberFilter);
    }
    if (query.memberId) {
      params.set("memberId", query.memberId);
    }
    if (query.q && query.q.trim()) {
      params.set("q", query.q.trim());
    }
    if (query.includeRecentDone !== undefined) {
      params.set("includeRecentDone", query.includeRecentDone ? "1" : "0");
    }
    if (typeof query.recentDoneLimit === "number") {
      params.set("recentDoneLimit", String(query.recentDoneLimit));
    }
    if (typeof query.limit === "number") {
      params.set("limit", String(query.limit));
    }
    const qs = params.toString();
    return requestJson<StudioGlobalBoardResponse>(
      `/api/dispatch/global/board${qs ? `?${qs}` : ""}`,
    );
  },

  getGlobalDispatch(options: { messageLimit?: number } = {}) {
    const params = new URLSearchParams();
    if (
      typeof options.messageLimit === "number" &&
      Number.isFinite(options.messageLimit) &&
      options.messageLimit > 0
    ) {
      params.set("messageLimit", String(Math.floor(options.messageLimit)));
    }
    const qs = params.toString();
    return requestJson<StudioGlobalDispatchState>(
      `/api/dispatch/global${qs ? `?${qs}` : ""}`,
    );
  },

  listGlobalDispatchMessages(
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ) {
    const params = new URLSearchParams();
    if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
      params.set("limit", String(Math.floor(options.limit)));
    }
    if (options.beforeCursor) {
      params.set("beforeCursor", options.beforeCursor);
    }
    if (options.afterCursor) {
      params.set("afterCursor", options.afterCursor);
    }
    if (options.aroundMessageId) {
      params.set("aroundMessageId", options.aroundMessageId);
    }
    const qs = params.toString();
    return requestJson<StudioGlobalMessagesPage>(
      `/api/dispatch/global/messages${qs ? `?${qs}` : ""}`,
    );
  },

  async uploadGlobalDispatchAttachment(file: File): Promise<DispatchAttachment> {
    const fd = new FormData();
    fd.append("file", file, file.name || "image.png");
    const res = await fetch(resolveApiUrl("/api/dispatch/global/attachments"), {
      method: "POST",
      credentials: "include",
      headers: buildAppAuthHeaders(),
      body: fd,
    });
    const body = (await res.json().catch(() => ({}))) as {
      attachment?: DispatchAttachment;
      message?: string;
      error?: { code?: string; message?: string };
    };
    if (!res.ok || !body.attachment) {
      notifyUnauthorizedApi(
        "/api/dispatch/global/attachments",
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传图片失败",
      );
      throw new ApiError(
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传图片失败",
      );
    }
    return body.attachment;
  },

  sendGlobalDispatchMessage(params: {
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    signal?: AbortSignal;
  }) {
    const attachmentIds = params.attachmentIds?.filter(Boolean) ?? [];
    const targetProjectIds = params.targetProjectIds?.filter(Boolean) ?? [];
    const quotes = params.quotes?.filter(Boolean) ?? [];
    const payload = {
      text: params.text,
      targetProjectIds,
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
      ...(quotes.length > 0 ? { quotes } : {}),
    };
    return requestJson<{
      userMessage: StudioGlobalDispatchMessage;
      thread: StudioGlobalThread;
    }>("/api/dispatch/global/messages", {
      method: "POST",
      body: JSON.stringify(payload),
      signal: params.signal,
    });
  },

  resolveGlobalDispatchDecision(
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
  ) {
    const rawChoice =
      typeof choiceOrInput === "string"
        ? choiceOrInput
        : (choiceOrInput.choice ?? "");
    const rawFreeText =
      typeof choiceOrInput === "string"
        ? (customNote ?? "")
        : (choiceOrInput.freeText ??
          choiceOrInput.customNote ??
          customNote ??
          "");
    const choice = rawChoice.trim() || undefined;
    const freeText = rawFreeText.trim() || undefined;
    const payload: Record<string, string> = {};
    if (choice) {
      payload.choice = choice;
    }
    if (freeText) {
      payload.freeText = freeText;
      if (choice) {
        payload.customNote = freeText;
      }
    }
    return requestJson<{
      message: StudioGlobalDispatchMessage;
      thread: StudioGlobalThread;
    }>(
      `/api/dispatch/global/decisions/${encodeURIComponent(messageId)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  createCraftProject(payload: {
    name?: string;
    idea: string;
    engineType?: ProjectEngineType;
    genre?: StarterGameGenre;
    artStyle?: string;
    localPath?: string;
    parentDir?: string;
    orgTemplateSlug?: string | null;
    autoStart?: boolean;
  }) {
    return requestJson<{
      project: Project;
      thread: ProjectDispatchThread;
      userMessage: DispatchMessage | null;
    }>("/api/dispatch/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getProjectDispatch(
    projectId: string,
    options: { messageLimit?: number } = {},
  ) {
    const params = new URLSearchParams();
    if (
      typeof options.messageLimit === "number" &&
      Number.isFinite(options.messageLimit) &&
      options.messageLimit > 0
    ) {
      params.set("messageLimit", String(Math.floor(options.messageLimit)));
    }
    const qs = params.toString();
    return requestJson<ProjectDispatchState>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch${qs ? `?${qs}` : ""}`,
    );
  },

  listDispatchMessages(
    projectId: string,
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ) {
    const params = new URLSearchParams();
    if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
      params.set("limit", String(Math.floor(options.limit)));
    }
    if (options.beforeCursor) {
      params.set("beforeCursor", options.beforeCursor);
    }
    if (options.afterCursor) {
      params.set("afterCursor", options.afterCursor);
    }
    if (options.aroundMessageId) {
      params.set("aroundMessageId", options.aroundMessageId);
    }
    const qs = params.toString();
    return requestJson<DispatchMessagesPage>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/messages${qs ? `?${qs}` : ""}`,
    );
  },

  getProjectExecutionTrace(
    projectId: string,
    options: {
      capsuleMessageId?: string;
      scope?: "latest" | "all";
      includeInbox?: boolean;
      ticketId?: string;
      workItemId?: string;
    } = {},
  ) {
    const params = new URLSearchParams();
    if (options.capsuleMessageId) {
      params.set("capsuleMessageId", options.capsuleMessageId);
    }
    if (options.scope) {
      params.set("scope", options.scope);
    }
    if (options.includeInbox !== undefined) {
      params.set("includeInbox", options.includeInbox ? "1" : "0");
    }
    if (options.ticketId) {
      params.set("ticketId", options.ticketId);
    }
    if (options.workItemId) {
      params.set("workItemId", options.workItemId);
    }
    const qs = params.toString();
    return requestJson<ProjectExecutionTrace>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/trace${qs ? `?${qs}` : ""}`,
    );
  },

  listProjectDecisions(
    projectId: string,
    options?: { includeLegacyInbox?: boolean },
  ) {
    const params = new URLSearchParams();
    if (options?.includeLegacyInbox === false) {
      params.set("includeLegacyInbox", "false");
    }
    const qs = params.toString();
    return requestJson<ProjectDecisionsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/decisions${qs ? `?${qs}` : ""}`,
    );
  },

  async uploadDispatchAttachment(
    projectId: string,
    file: File,
  ): Promise<DispatchAttachment> {
    const fd = new FormData();
    fd.append("file", file, file.name || "image.png");
    const res = await fetch(
      resolveApiUrl(
        `/api/projects/${encodeURIComponent(projectId)}/dispatch/attachments`,
      ),
      {
        method: "POST",
        credentials: "include",
        headers: buildAppAuthHeaders(),
        body: fd,
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      attachment?: DispatchAttachment;
      message?: string;
      error?: { code?: string; message?: string };
    };
    if (!res.ok || !body.attachment) {
      notifyUnauthorizedApi(
        `/api/projects/${encodeURIComponent(projectId)}/dispatch/attachments`,
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传图片失败",
      );
      throw new ApiError(
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传图片失败",
      );
    }
    return body.attachment;
  },

  sendDispatchMessage(
    projectId: string,
    text: string,
    options?: {
      signal?: AbortSignal;
      attachmentIds?: string[];
      mode?: ChatInteractionMode;
      quotes?: ChatQuote[];
    },
  ) {
    const attachmentIds = options?.attachmentIds?.filter(Boolean) ?? [];
    const quotes = options?.quotes?.filter(Boolean) ?? [];
    const payload: Record<string, unknown> = {
      text,
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
      ...(options?.mode === "explore" ? { mode: "explore" } : {}),
      ...(quotes.length > 0 ? { quotes } : {}),
    };
    return requestJson<{
      userMessage: DispatchMessage;
      thread: ProjectDispatchThread;
      receipt?: {
        messageId: string;
        routeTarget: "fast_command" | "explore" | "coordinator";
        lane: IntentLane;
        reason: string;
      };
    }>(`/api/projects/${encodeURIComponent(projectId)}/dispatch/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal: options?.signal,
    });
  },

  resolveDispatchDecision(
    projectId: string,
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
  ) {
    const rawChoice =
      typeof choiceOrInput === "string"
        ? choiceOrInput
        : (choiceOrInput.choice ?? "");
    const rawFreeText =
      typeof choiceOrInput === "string"
        ? (customNote ?? "")
        : (choiceOrInput.freeText ??
          choiceOrInput.customNote ??
          customNote ??
          "");
    const choice = rawChoice.trim() || undefined;
    const freeText = rawFreeText.trim() || undefined;
    const payload: Record<string, string> = {};
    if (choice) {
      payload.choice = choice;
    }
    if (freeText) {
      payload.freeText = freeText;
      if (choice) {
        payload.customNote = freeText;
      }
    }
    return requestJson<{
      message: DispatchMessage;
      thread: ProjectDispatchThread;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/decisions/${encodeURIComponent(messageId)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateProjectDispatchSettings(
    projectId: string,
    patch: Partial<{
      dispatcherAgent: string | null;
      dispatcherModel: string | null;
      status: DispatchThreadStatus;
    }>,
  ) {
    return requestJson<{
      thread: ProjectDispatchThread;
      pendingCoordinatorSwitch?: PendingCoordinatorSwitch | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/settings`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  getDispatchWorkerLogs(
    projectId: string,
    jobId: string,
    limit = 120,
    raw = false,
    assignmentId?: string,
  ) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (raw) params.set("raw", "1");
    if (assignmentId) params.set("assignmentId", assignmentId);
    return requestJson<WorkerLogsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/logs?${params.toString()}`,
    );
  },

  sendDispatchWorkerMessage(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes?: ChatQuote[],
    attachmentIds?: string[],
  ) {
    const validQuotes = quotes?.filter(Boolean) ?? [];
    const validAttachmentIds = Array.from(
      new Set((attachmentIds ?? []).filter(Boolean)),
    );
    const body: Record<string, unknown> = {
      message,
      interrupt,
      ...(validQuotes.length > 0 ? { quotes: validQuotes } : {}),
      ...(validAttachmentIds.length > 0
        ? { attachmentIds: validAttachmentIds }
        : {}),
    };
    return requestJson<SendWorkerMessageResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  steerDispatchWorker(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes?: ChatQuote[],
  ) {
    const validQuotes = quotes?.filter(Boolean) ?? [];
    const body =
      validQuotes.length > 0
        ? { message, interrupt, quotes: validQuotes }
        : { message, interrupt };
    return requestJson<SendWorkerMessageResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/steer`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  stopDispatchWorker(projectId: string, jobId: string) {
    return requestJson<{ job: WorkerJob }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/stop`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  retryDispatchWorker(
    projectId: string,
    jobId: string,
    mode: "incremental" | "escalate_t3" | "rollback_fresh" = "incremental",
  ) {
    return requestJson<{ job: WorkerJob }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/retry`,
      {
        method: "POST",
        body: JSON.stringify({ mode }),
      },
    );
  },

  resumeTicketRecovery(
    projectId: string,
    ticketId: string,
    payload: ResumeTicketRecoveryInput,
  ) {
    return requestJson<ResumeTicketRecoveryResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/scheduling/tickets/${encodeURIComponent(ticketId)}/resume-recovery`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  archiveDispatchWorker(
    projectId: string,
    jobId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ) {
    const mode = options?.mode ?? "archive";
    const qs = buildQuery({ mode });
    return requestJson<{
      ok: boolean;
      jobId: string;
      mode: "archive" | "permanent";
      archivedAt: number | null;
      alreadyArchived?: boolean;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}${qs}`,
      {
        method: "DELETE",
        body: JSON.stringify({
          mode,
          ...(options?.reason ? { reason: options.reason } : {}),
        }),
      },
    );
  },

  restoreDispatchWorker(projectId: string, jobId: string) {
    return requestJson<{ ok: boolean; jobId: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/workers/${encodeURIComponent(jobId)}/restore`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  listArchivedBoardItems(projectId: string) {
    return requestJson<{ jobs: WorkerJob[]; dagTasks: Task[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/board/archived`,
    );
  },

  batchCleanupBoardItems(
    projectId: string,
    payload: {
      jobIds?: string[];
      dagTaskIds?: string[];
      mode?: "archive" | "permanent";
      reason?: string;
    },
  ) {
    return requestJson<{
      ok: boolean;
      mode: "archive" | "permanent";
      cleanedJobIds: string[];
      cleanedDagTaskIds: string[];
      skippedJobIds: string[];
      skippedDagTaskIds: string[];
      failedItems?: Array<{ kind: "job" | "dag"; id: string; error: string }>;
      totalCleaned: number;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/board/cleanup`,
      {
        method: "POST",
        body: JSON.stringify({
          jobIds: payload.jobIds ?? [],
          dagTaskIds: payload.dagTaskIds ?? [],
          mode: payload.mode ?? "archive",
          ...(payload.reason ? { reason: payload.reason } : {}),
        }),
      },
    );
  },

  batchRestoreBoardItems(
    projectId: string,
    payload: { jobIds?: string[]; dagTaskIds?: string[] },
  ) {
    return requestJson<{
      ok: boolean;
      restoredJobIds: string[];
      restoredDagTaskIds: string[];
      totalRestored: number;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/board/restore`,
      {
        method: "POST",
        body: JSON.stringify({
          jobIds: payload.jobIds ?? [],
          dagTaskIds: payload.dagTaskIds ?? [],
        }),
      },
    );
  },

  archiveDagTask(
    taskId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ) {
    const mode = options?.mode ?? "archive";
    const qs = buildQuery({ mode });
    return requestJson<{
      ok: boolean;
      taskId: string;
      mode: "archive" | "permanent";
      archivedAt?: number | null;
      alreadyArchived?: boolean;
    }>(`/api/tasks/${encodeURIComponent(taskId)}${qs}`, {
      method: "DELETE",
      body: JSON.stringify({
        mode,
        ...(options?.reason ? { reason: options.reason } : {}),
      }),
    });
  },

  restoreDagTask(taskId: string) {
    return requestJson<{ ok: boolean; task: Task }>(
      `/api/tasks/${encodeURIComponent(taskId)}/restore`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  recoverInterruptedThread(projectId: string) {
    return requestJson<{ recovered: boolean; thread: ProjectDispatchThread }>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/recover`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  compactProjectHistory(projectId: string) {
    return requestJson<{
      compaction: DispatchCompactionRecord | null;
      thread: ProjectDispatchThread;
    }>(`/api/projects/${encodeURIComponent(projectId)}/dispatch/compact`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  getProjectMetrics(projectId: string) {
    return requestJson<ProjectMetricsPayload>(
      `/api/projects/${encodeURIComponent(projectId)}/dispatch/metrics`,
    );
  },

  getProjectKnowledge(projectId: string) {
    return requestJson<ProjectKnowledgeListing>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge`,
    );
  },

  getProjectKnowledgeFile(projectId: string, filePath: string) {
    return requestJson<{ item: ProjectKnowledgeItem; content: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/file?path=${encodeURIComponent(filePath)}`,
    );
  },

  saveProjectKnowledgeFile(
    projectId: string,
    payload: {
      category: KnowledgeCategory;
      fileName: string;
      content: string;
      docType?: KnowledgeDocType;
    },
  ) {
    return requestJson<{ item: ProjectKnowledgeItem; content: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/file`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateProjectKnowledgeFile(
    projectId: string,
    payload: {
      path: string;
      content: string;
    },
  ) {
    return requestJson<{ item: ProjectKnowledgeItem; content: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/file`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteProjectKnowledgeFile(projectId: string, filePath: string) {
    return requestJson<{ ok: true; deletedPath: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/file?path=${encodeURIComponent(filePath)}`,
      {
        method: "DELETE",
      },
    );
  },

  getProjectLedgers(projectId: string) {
    return requestJson<ProjectLedgersPayload>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/ledgers`,
    );
  },

  refreshProjectLedgers(projectId: string) {
    return requestJson<ProjectLedgersPayload>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/ledgers/refresh`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  updateKnowledgeDocStatus(
    projectId: string,
    filePath: string,
    status: KnowledgeDocStatus,
    supersededBy?: string,
  ) {
    return requestJson<{ item: ProjectKnowledgeItem; content: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ path: filePath, status, supersededBy }),
      },
    );
  },

  updateKnowledgeDocAdmission(
    projectId: string,
    filePath: string,
    admitted: boolean,
    docType?: KnowledgeDocType,
  ) {
    return requestJson<{ item: ProjectKnowledgeItem; content: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/knowledge/admission`,
      {
        method: "PATCH",
        body: JSON.stringify({ path: filePath, admitted, docType }),
      },
    );
  },

  listProjectTaskReports(projectId: string, query?: ListTaskReportsQuery) {
    const qs = new URLSearchParams();
    if (query?.status && query.status !== "all") qs.set("status", query.status);
    if (query?.source && query.source !== "all") qs.set("source", query.source);
    if (query?.reportType && query.reportType !== "all") {
      qs.set("reportType", query.reportType);
    }
    if (query?.role) qs.set("role", query.role);
    if (query?.q) qs.set("q", query.q);
    if (query?.workItemId) qs.set("workItemId", query.workItemId);
    if (query?.unlinkedOnly !== undefined) {
      qs.set("unlinkedOnly", query.unlinkedOnly ? "true" : "false");
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<ProjectTaskReportsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/task-reports${suffix}`,
    );
  },

  getProjectTaskReport(projectId: string, taskId: string) {
    return requestJson<{ report: TaskReportRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}`,
    );
  },

  upsertProjectTaskReport(
    projectId: string,
    taskId: string,
    payload: UpsertTaskReportInput,
  ) {
    return requestJson<{ report: TaskReportRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  getTaskReportDiffFiles(projectId: string, taskId: string) {
    return requestJson<TaskReportDiffFilesResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}/diff-files`,
    );
  },

  getTaskReportFileDiff(
    projectId: string,
    taskId: string,
    params: {
      path: string;
      oldPath?: string | null;
      contextLines?: number;
      offsetLines?: number;
      maxLines?: number;
      forceLarge?: boolean;
    },
  ) {
    const qs = new URLSearchParams();
    qs.set("path", params.path);
    if (params.oldPath) qs.set("oldPath", params.oldPath);
    if (params.contextLines !== undefined) {
      qs.set("contextLines", String(params.contextLines));
    }
    if (params.offsetLines !== undefined) {
      qs.set("offsetLines", String(params.offsetLines));
    }
    if (params.maxLines !== undefined) {
      qs.set("maxLines", String(params.maxLines));
    }
    if (params.forceLarge) {
      qs.set("forceLarge", "true");
    }
    return requestJson<TaskReportFileDiffResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}/diff?${qs.toString()}`,
    );
  },

  buildTaskReportDiffRawUrl(
    projectId: string,
    taskId: string,
    filePath: string,
    side: "new" | "old" = "new",
  ): string {
    return `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}/diff-raw?path=${encodeURIComponent(filePath)}&side=${side}`;
  },

  listEvolutionProposals(filters?: {
    projectId?: string;
    status?: "draft" | "approved" | "rejected" | "all";
  }) {
    const qs = new URLSearchParams();
    if (filters?.projectId) qs.set("projectId", filters.projectId);
    if (filters?.status) qs.set("status", filters.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ proposals: EvolutionProposal[] }>(
      `/api/evolution/proposals${suffix}`,
    );
  },

  reflectProjectEvolution(
    projectId: string,
    payload?: { triggerKind?: string; sourceJobId?: string; note?: string },
  ) {
    return requestJson<{ proposals: EvolutionProposal[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/evolution/reflect`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    );
  },

  approveEvolutionProposal(proposalId: string) {
    return requestJson<{ proposal: EvolutionProposal }>(
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  rejectEvolutionProposal(proposalId: string, reason?: string) {
    return requestJson<{ proposal: EvolutionProposal }>(
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },

  /** 探测指定局域网服务端的最小服务标识（免鉴权） */
  async lanDiscover(baseUrl: string): Promise<LanServerInfo> {
    const clean = baseUrl.trim().replace(/\/+$/, "");
    const res = await fetch(`${clean}/api/lan/discover`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new ApiError(res.status, "LAN_DISCOVER_FAILED", "无法连接到该局域网 GameStudio 服务");
    }
    return (await res.json()) as LanServerInfo;
  },

  /** 手机端向发现的局域网服务端发起首次配对授权请求 */
  async createLanPairingRequest(
    baseUrl: string,
    payload: {
      deviceId: string;
      deviceName: string;
      devicePlatform: "android" | "ios" | "web" | "desktop";
      deviceModel?: string;
      appVersion?: string;
    },
  ): Promise<{ request: LanPairingRequestPublic; pollSecret: string }> {
    const clean = baseUrl.trim().replace(/\/+$/, "");
    const res = await fetch(`${clean}/api/lan/pair/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      throw new ApiError(
        res.status,
        typeof data.error === "string" ? data.error : "LAN_PAIRING_REQUEST_FAILED",
        typeof data.message === "string" ? data.message : "发起局域网授权请求失败",
      );
    }
    return data as { request: LanPairingRequestPublic; pollSecret: string };
  },

  /** 手机端轮询局域网配对状态（桌面批准后一次性返回 sessionToken） */
  async pollLanPairingStatus(
    baseUrl: string,
    requestId: string,
    pollSecret: string,
  ): Promise<{
    status: LanPairingStatus;
    expiresAt: number;
    claimed?: boolean;
    sessionToken?: string;
    deviceRecordId?: string;
    user?: User;
    producerMemberId?: string;
  }> {
    const clean = baseUrl.trim().replace(/\/+$/, "");
    const res = await fetch(
      `${clean}/api/lan/pair/requests/${encodeURIComponent(requestId)}/status`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pollSecret }),
      },
    );
    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      throw new ApiError(
        res.status,
        typeof data.error === "string" ? data.error : "LAN_PAIRING_POLL_FAILED",
        typeof data.message === "string" ? data.message : "查询配对状态失败",
      );
    }
    return data as {
      status: LanPairingStatus;
      expiresAt: number;
      claimed?: boolean;
      sessionToken?: string;
      deviceRecordId?: string;
      user?: User;
      producerMemberId?: string;
    };
  },

  /** 桌面端读取局域网发现状态、待确认配对请求与已授权设备列表 */
  getLanDiscoveryStatus() {
    return requestJson<LanDiscoveryStatusResponse>("/api/lan/status");
  },

  /** 桌面端确认授权手机连接并记住设备 */
  approveLanPairingRequest(requestId: string) {
    return requestJson<{ request: LanPairingRequestPublic; device: PairedDevice }>(
      `/api/lan/pair/requests/${encodeURIComponent(requestId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  /** 桌面端拒绝手机配对请求 */
  rejectLanPairingRequest(requestId: string) {
    return requestJson<{ request: LanPairingRequestPublic }>(
      `/api/lan/pair/requests/${encodeURIComponent(requestId)}/reject`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  /** 桌面端撤销已授权移动设备（立即失效令牌与断开 WS） */
  revokePairedDevice(deviceRecordId: string) {
    return requestJson<{
      ok: boolean;
      device: PairedDevice;
      disconnectedSockets: number;
    }>(`/api/lan/devices/${encodeURIComponent(deviceRecordId)}`, {
      method: "DELETE",
    });
  },

  /** 插件商店：查询已安装与可发现插件目录 */
  listStudioPlugins(query: Partial<ListStudioPluginsQuery> = {}) {
    const params = new URLSearchParams();
    if (query.kind && query.kind !== "all") {
      params.set("kind", query.kind);
    }
    if (query.engineType && query.engineType !== "all") {
      params.set("engineType", query.engineType);
    }
    if (query.installedOnly !== undefined) {
      params.set("installedOnly", String(query.installedOnly));
    }
    if (query.q && query.q.trim()) {
      params.set("q", query.q.trim());
    }
    const qs = params.toString();
    return requestJson<{ plugins: StudioPluginRecord[] }>(
      qs ? `/api/plugins?${qs}` : "/api/plugins",
    );
  },

  /** 插件管理：安装/卸载/启用/禁用/保存插件配置 */
  updateStudioPlugin(pluginId: string, patch: UpdateStudioPluginState) {
    return requestJson<{ plugin: StudioPluginRecord }>(
      `/api/plugins/${encodeURIComponent(pluginId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  /** 插件商店：注册新的游戏预览或能力插件 */
  registerStudioPlugin(input: RegisterStudioPluginInput) {
    return requestJson<{ plugin: StudioPluginRecord }>("/api/plugins/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** 插件管理：删除自定义注册插件 */
  deleteStudioPlugin(pluginId: string) {
    return requestJson<{ deleted: boolean; pluginId: string }>(
      `/api/plugins/${encodeURIComponent(pluginId)}`,
      {
        method: "DELETE",
      },
    );
  },

  /** 签发插件预览沙箱短期 HMAC 令牌 */
  requestPluginSandboxToken(
    projectId: string,
    pluginId?: string,
    ttlSec?: number,
  ) {
    return requestJson<PluginSandboxTokenResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/sandbox-token`,
      {
        method: "POST",
        body: JSON.stringify({
          ...(pluginId ? { pluginId } : {}),
          ...(ttlSec !== undefined ? { ttlSec } : {}),
        }),
      },
    );
  },

  /** Unity 游戏预览插件：获取工程检测、WebGL 构建定位与无头打包任务状态 */
  getUnityPreviewStatus(projectId: string) {
    return requestJson<UnityPreviewStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/status`,
    );
  },

  /** Unity 游戏预览插件：绑定项目级自定义 WebGL 构建目录 */
  updateUnityPreviewConfig(
    projectId: string,
    payload: UpdateUnityPreviewConfigBody,
  ) {
    return requestJson<UnityPreviewStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/config`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 游戏预览插件：触发本机 Unity Editor 无头 WebGL 打包 */
  triggerUnityWebGLBuild(
    projectId: string,
    payload: Partial<TriggerUnityWebGLBuildBody> = {},
  ) {
    return requestJson<{
      buildJob: UnityPreviewBuildJob;
      status: UnityPreviewStatusResponse;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/build`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 游戏预览插件：生成可交互 WASM 校验样本用于实机预览验证 */
  generateUnityPreviewSample(
    projectId: string,
    payload: Partial<GenerateUnitySampleBody> = {},
  ) {
    return requestJson<UnityPreviewStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/sample`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 原生实时推流（Live）：查询当前项目实时画面推流状态 */
  getUnityLiveStatus(projectId: string) {
    return requestJson<UnityLiveStatus>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/status`,
    );
  },

  /** Unity 原生实时推流（Live）：启动双载体实时推流（editor_attach / standalone_player） */
  startUnityLive(projectId: string, payload: Partial<UnityLiveStartBody> = {}) {
    return requestJson<UnityLiveStatus>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/start`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 原生实时推流（Live）：停止推流并回收后台 Standalone Player 进程 */
  stopUnityLive(projectId: string) {
    return requestJson<UnityLiveStatus>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/stop`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },

  /** Unity 原生实时推流（Live）：发送 Play/Pause/Step/LoadScene/Reload 控制指令 */
  controlUnityLive(projectId: string, payload: UnityLiveControlBody) {
    return requestJson<{ sent: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/control`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 原生实时推流（Live）：HTTP 兜底发送键鼠输入事件 */
  sendUnityLiveInput(projectId: string, payload: UnityLiveInputEvent) {
    return requestJson<{ sent: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/input`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 原生实时推流（Live）：截取当前画面帧并落盘 */
  captureUnityLiveScreenshot(
    projectId: string,
    payload: { fileName?: string } = {},
  ) {
    return requestJson<{
      filePath: string;
      width: number;
      height: number;
      codec: "jpeg" | "h264";
      ts: number;
      dataBase64: string;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/screenshot`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  /** Unity 原生实时推流（Live）：读取 Unity Console 日志缓冲 */
  getUnityLiveConsole(projectId: string, limit = 100) {
    return requestJson<{ entries: UnityLiveConsoleEntry[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/live/console?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  /** 通用自定义游戏预览插件：查询可预览构建状态 */
  getCustomPluginPreviewStatus(projectId: string, pluginId: string) {
    return requestJson<CustomPluginPreviewStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/preview-status`,
    );
  },

  /** Super Agent Harness v2 APIs */
  getProjectHarnessState(projectId: string) {
    return requestJson<{
      activePlan: ExplorePlan | null;
      plans: ExplorePlan[];
      expandedTicketsByPlanId?: Record<
        string,
        Array<{
          id: string;
          title: string;
          roleLabel: string;
          status: string;
          updatedAt: number;
        }>
      >;
      hooks: ProjectHooksConfig;
      projectTasteProfile: TasteProfile;
      studioTasteProfile: TasteProfile;
    }>(`/api/projects/${encodeURIComponent(projectId)}/harness/state`);
  },

  getExplorePlan(projectId: string, planId: string) {
    return requestJson<{
      plan: ExplorePlan;
      expandedTickets: Array<{
        id: string;
        title: string;
        roleLabel: string;
        status: string;
        updatedAt: number;
      }>;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}`,
    );
  },

  reviseExplorePlan(
    projectId: string,
    planId: string,
    body: {
      annotationIds?: string[];
      questionAnswers?: Array<{ questionId: string; answer: string }>;
      producerNote?: string;
    },
  ) {
    return requestJson<{
      plan: ExplorePlan;
      submittedAnnotationCount: number;
      queued: boolean;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}/revise`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },

  updateExplorePlan(
    projectId: string,
    planId: string,
    patch: Partial<
      Pick<
        ExplorePlan,
        | "title"
        | "summary"
        | "proposalMd"
        | "openQuestions"
        | "goals"
        | "nonGoals"
        | "lockedDecisions"
        | "defaultAssumptions"
        | "acceptanceCriteria"
        | "tasks"
        | "status"
      >
    >,
  ) {
    return requestJson<{ plan: ExplorePlan }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  saveExplorePlan(
    projectId: string,
    planId: string,
    options?: { promoteToWiki?: boolean },
  ) {
    return requestJson<{ plan: ExplorePlan; artifactPath: string | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}/save`,
      { method: "POST", body: JSON.stringify(options ?? {}) },
    );
  },

  expandExplorePlan(
    projectId: string,
    planId: string,
    options?: { selectedTaskKeys?: string[] },
  ) {
    return requestJson<{ plan: ExplorePlan; tickets: SchedulingTicket[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}/expand`,
      { method: "POST", body: JSON.stringify(options ?? {}) },
    );
  },

  skipExplorePlanToDispatch(projectId: string, planId: string) {
    return requestJson<{ plan: ExplorePlan; queued: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/explore/plans/${encodeURIComponent(planId)}/skip-to-dispatch`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },

  upsertProjectHookRule(projectId: string, rule: ProjectHookRule) {
    return requestJson<{ hooks: ProjectHooksConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/harness/hooks/rules`,
      { method: "POST", body: JSON.stringify(rule) },
    );
  },

  deleteProjectHookRule(projectId: string, ruleId: string) {
    return requestJson<{ hooks: ProjectHooksConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/harness/hooks/rules/${encodeURIComponent(ruleId)}`,
      { method: "DELETE" },
    );
  },

  getStudioTasteProfile() {
    return requestJson<{ profile: TasteProfile }>("/api/harness/taste-profile");
  },

  addStudioTasteItem(input: {
    category?: TasteProfileCategory;
    rule: string;
    rationale?: string;
  }) {
    return requestJson<{ profile: TasteProfile }>("/api/harness/taste-profile", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateStudioTasteItem(
    itemId: string,
    patch: { category?: TasteProfileCategory; rule?: string; enabled?: boolean },
  ) {
    return requestJson<{ profile: TasteProfile }>(
      `/api/harness/taste-profile/${encodeURIComponent(itemId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  deleteStudioTasteItem(itemId: string) {
    return requestJson<{ profile: TasteProfile }>(
      `/api/harness/taste-profile/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    );
  },

  listReportAnnotations(
    projectId: string,
    query?: ListReportAnnotationsQuery,
  ) {
    const qs = new URLSearchParams();
    if (query?.targetKind) qs.set("targetKind", query.targetKind);
    if (query?.targetKey) qs.set("targetKey", query.targetKey);
    if (query?.status && query.status !== "all") qs.set("status", query.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<ReportAnnotationsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations${suffix}`,
    );
  },

  getProjectReportAnnotationCounts(projectId: string) {
    return requestJson<ReportAnnotationCountsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations/counts`,
    );
  },

  createReportAnnotation(
    projectId: string,
    input: CreateReportAnnotationInput,
  ) {
    return requestJson<{ annotation: ReportAnnotation }>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  updateReportAnnotation(
    projectId: string,
    annotationId: string,
    patch: UpdateReportAnnotationInput,
  ) {
    return requestJson<{ annotation: ReportAnnotation }>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations/${encodeURIComponent(annotationId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  deleteReportAnnotation(projectId: string, annotationId: string) {
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations/${encodeURIComponent(annotationId)}`,
      {
        method: "DELETE",
      },
    );
  },

  convertReportAnnotations(
    projectId: string,
    input: ConvertReportAnnotationsInput,
  ) {
    return requestJson<ConvertReportAnnotationsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/report-annotations/convert`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  // --- First-Run Onboarding Wizard ---
  getOnboarding() {
    return requestJson<OnboardingState>("/api/onboarding");
  },

  updateOnboarding(patch: PatchOnboardingBody) {
    return requestJson<OnboardingState>("/api/onboarding", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  // ==================== Multi-Member Org / Templates / Work Items / Gantt ====================

  getOrgFeatureFlags() {
    return requestJson<{
      featureFlags: OrgFeatureFlags;
      defaultNewProjectOrgTemplateSlug: string;
      autoCreateItemForL1Tickets: boolean;
      maxOrgDepth: number;
      maxBots: number;
      directorDailyDigestEnabled?: boolean;
      directorDailyDigestHour?: number;
      memorySweepIntervalHours?: number;
      memoryCompactionIntervalDays?: number;
      exportMemoryMirrorToWorkspace?: boolean;
      guardrails?: OrgGuardrailConfig;
    }>("/api/org/feature-flags");
  },

  getPersonalOrgInbox(includeRead = false) {
    return requestJson<{
      memberId: string | null;
      needsYouItems: WorkItem[];
      assignedToMeItems: WorkItem[];
      ownedByMeItems: WorkItem[];
      unclaimedItems: WorkItem[];
      unreadDecisions: number;
      deliveries?: OrgInboxMessageItem[];
      directorDigests?: OrgInboxMessageItem[];
      pendingMemberProposals?: OrgMemberProposal[];
      unreadMentions?: number;
      unreadMessages?: number;
      readState?: InboxReadState;
    }>(`/api/org/inbox${includeRead ? "?includeRead=true" : ""}`);
  },

  listArchetypes(includeArchived = false) {
    return requestJson<{ archetypes: Archetype[] }>(
      `/api/archetypes${includeArchived ? "?includeArchived=true" : ""}`,
    );
  },

  createArchetype(input: CreateArchetypeInput) {
    return requestJson<{ archetype: Archetype }>("/api/archetypes", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  archiveArchetype(id: string) {
    return requestJson<{ archetype: Archetype }>(
      `/api/archetypes/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  listMemberTemplates(params?: {
    scope?: string;
    projectId?: string;
    kind?: string;
    category?: string;
    includeArchived?: boolean;
  }) {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set("scope", params.scope);
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.category) qs.set("category", params.category);
    if (params?.includeArchived) qs.set("includeArchived", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ templates: MemberTemplate[] }>(`/api/member-templates${suffix}`);
  },

  createMemberTemplate(input: CreateMemberTemplateInput) {
    return requestJson<{ template: MemberTemplate }>("/api/member-templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateMemberTemplate(id: string, patch: UpdateMemberTemplateInput) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/member-templates/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  cloneMemberTemplate(
    id: string,
    overrides?: { slug?: string; name?: string; scope?: "studio" | "project"; projectId?: string | null },
  ) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/member-templates/${encodeURIComponent(id)}/clone`,
      { method: "POST", body: JSON.stringify(overrides ?? {}) },
    );
  },

  archiveMemberTemplate(id: string) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/member-templates/${encodeURIComponent(id)}/archive`,
      { method: "POST" },
    );
  },

  restoreMemberTemplate(id: string) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/member-templates/${encodeURIComponent(id)}/restore`,
      { method: "POST" },
    );
  },

  trustMemberTemplate(id: string) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/member-templates/${encodeURIComponent(id)}/trust`,
      { method: "POST" },
    );
  },

  listMemberTemplateVersions(id: string) {
    return requestJson<{ versions: MemberTemplateVersion[] }>(
      `/api/member-templates/${encodeURIComponent(id)}/versions`,
    );
  },

  exportMemberTemplate(id: string) {
    return requestJson<MemberTemplateExportBundle>(
      `/api/member-templates/${encodeURIComponent(id)}/export`,
    );
  },

  importMemberTemplate(bundle: unknown, options?: { scope?: "studio" | "project"; projectId?: string | null }) {
    return requestJson<{ template: MemberTemplate; warnings: string[] }>(
      "/api/member-templates/import",
      { method: "POST", body: JSON.stringify({ bundle, ...options }) },
    );
  },

  importTemplateFromLegacyRole(roleProfileId: string, overrides?: { slug?: string; name?: string }) {
    return requestJson<{ template: MemberTemplate }>(
      "/api/member-templates/import-from-legacy-role",
      { method: "POST", body: JSON.stringify({ roleProfileId, ...overrides }) },
    );
  },

  listOrgTemplates(params?: { scope?: string; projectId?: string; includeArchived?: boolean }) {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set("scope", params.scope);
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.includeArchived) qs.set("includeArchived", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ templates: OrgTemplate[] }>(`/api/org-templates${suffix}`);
  },

  createOrgTemplate(input: CreateOrgTemplateInput) {
    return requestJson<{ template: OrgTemplate }>("/api/org-templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateOrgTemplate(id: string, patch: UpdateOrgTemplateInput) {
    return requestJson<{ template: OrgTemplate }>(
      `/api/org-templates/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  cloneOrgTemplate(id: string, overrides?: { slug?: string; name?: string }) {
    return requestJson<{ template: OrgTemplate }>(
      `/api/org-templates/${encodeURIComponent(id)}/clone`,
      { method: "POST", body: JSON.stringify(overrides ?? {}) },
    );
  },

  archiveOrgTemplate(id: string) {
    return requestJson<{ template: OrgTemplate }>(
      `/api/org-templates/${encodeURIComponent(id)}/archive`,
      { method: "POST" },
    );
  },

  restoreOrgTemplate(id: string) {
    return requestJson<{ template: OrgTemplate }>(
      `/api/org-templates/${encodeURIComponent(id)}/restore`,
      { method: "POST" },
    );
  },

  exportOrgTemplate(id: string) {
    return requestJson<OrgTemplateExportBundle>(
      `/api/org-templates/${encodeURIComponent(id)}/export`,
    );
  },

  importOrgTemplate(bundle: unknown) {
    return requestJson<{ template: OrgTemplate }>("/api/org-templates/import", {
      method: "POST",
      body: JSON.stringify({ bundle }),
    });
  },

  getProjectOrgSettings(projectId: string) {
    return requestJson<{ orgSettings: ProjectOrgSettings }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/settings`,
    );
  },

  updateProjectOrgSettings(
    projectId: string,
    patch: Partial<{
      orgMode: "solo" | "team";
      autoCreateItemForL1Tickets: boolean;
      maxOrgDepth: number | null;
      maxBots: number | null;
      dailyBudgetUsd: number | null;
      allowR2CodeSummary: boolean;
    }>,
  ) {
    return requestJson<{ orgSettings: ProjectOrgSettings }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/settings`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  listProjectOrgMembers(projectId: string) {
    return requestJson<{
      members: ProjectOrgMember[];
      orgSettings: ProjectOrgSettings;
      effectivePermissions: OrgProjectPermissionsMap;
    }>(`/api/projects/${encodeURIComponent(projectId)}/org/members`);
  },

  createBlankProjectMember(
    projectId: string,
    input: {
      kind: "human" | "bot";
      displayName: string;
      title?: string;
      orgRole?: string;
      userId?: string | null;
      reportsToMemberId?: string | null;
      avatar?: Record<string, unknown>;
      behaviorProfile?: string;
      charterMd?: string;
      neverRules?: string[];
      readScope?: Record<string, unknown>;
      turnModelPrefs?: Record<string, unknown>;
      dispatchPrefs?: Record<string, unknown>;
      autonomy?: string;
      budget?: Record<string, unknown>;
      permissions?: Partial<OrgProjectPermissionsMap>;
      saveAsTemplate?: boolean;
      templateSlug?: string;
    },
  ) {
    return requestJson<{ member: ProjectOrgMember; savedTemplate?: MemberTemplate }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  instantiateProjectMember(
    projectId: string,
    input: {
      templateIdOrSlug: string;
      displayName?: string;
      title?: string;
      kind?: "human" | "bot";
      userId?: string | null;
      reportsToMemberId?: string | null;
      orgRole?: string;
      avatar?: Record<string, unknown>;
      botProfileOverrides?: {
        behaviorProfile?: string;
        charterMd?: string;
        neverRules?: string[];
        readScope?: Record<string, unknown>;
        turnModelPrefs?: Record<string, unknown>;
        dispatchPrefs?: Record<string, unknown>;
        autonomy?: string;
        budget?: Record<string, unknown>;
      };
      permissionsOverride?: Partial<OrgProjectPermissionsMap>;
    },
  ) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/instantiate-from-template`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateProjectOrgMember(
    projectId: string,
    memberId: string,
    patch: {
      displayName?: string;
      title?: string;
      orgRole?: string;
      avatar?: Record<string, unknown>;
      reportsToMemberId?: string | null;
      permissions?: Partial<OrgProjectPermissionsMap>;
      enabled?: boolean;
    },
  ) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  removeProjectOrgMember(
    projectId: string,
    memberId: string,
    options?: { replacementDirectorMemberId?: string | null },
  ) {
    const query = options?.replacementDirectorMemberId
      ? `?replacementDirectorMemberId=${encodeURIComponent(options.replacementDirectorMemberId)}`
      : "";
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}${query}`,
      { method: "DELETE" },
    );
  },

  async uploadMemberAvatar(
    projectId: string,
    memberId: string,
    file: File,
  ): Promise<{ member: ProjectOrgMember; avatar: Record<string, unknown> }> {
    const fd = new FormData();
    fd.append("file", file, file.name || "avatar.png");
    const url = `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/avatar`;
    const res = await fetch(resolveApiUrl(url), {
      method: "POST",
      credentials: "include",
      headers: buildAppAuthHeaders(),
      body: fd,
    });
    const body = (await res.json().catch(() => ({}))) as {
      member?: ProjectOrgMember;
      avatar?: Record<string, unknown>;
      message?: string;
      error?: { code?: string; message?: string };
    };
    if (!res.ok || !body.member) {
      notifyUnauthorizedApi(
        url,
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传成员头像失败",
      );
      throw new ApiError(
        res.status,
        body.error?.code || `HTTP_${res.status}`,
        body.error?.message || body.message || "上传成员头像失败",
      );
    }
    return { member: body.member, avatar: body.avatar ?? {} };
  },

  resetMemberAvatar(projectId: string, memberId: string) {
    return requestJson<{ member: ProjectOrgMember; avatar: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/avatar`,
      { method: "DELETE" },
    );
  },

  getMemberTemplateDiff(projectId: string, memberId: string) {
    return requestJson<{
      memberId: string;
      templateId: string | null;
      currentVersion: number | null;
      latestVersion: number | null;
      diffs: TemplateFieldDiff[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/template-diff`,
    );
  },

  syncMemberFromTemplate(projectId: string, memberId: string, fields: string[]) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/sync-template`,
      { method: "POST", body: JSON.stringify({ fields }) },
    );
  },

  saveMemberAsTemplate(
    projectId: string,
    memberId: string,
    input?: { scope?: "studio" | "project"; slug?: string; name?: string },
  ) {
    return requestJson<{ template: MemberTemplate }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/save-as-template`,
      { method: "POST", body: JSON.stringify(input ?? {}) },
    );
  },

  applyOrgTemplateToProject(projectId: string, orgTemplateIdOrSlug: string, selectedSlotKeys?: string[]) {
    return requestJson<{ orgTemplate: OrgTemplate; members: ProjectOrgMember[]; orgMode: "solo" | "team" }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/apply-org-template`,
      { method: "POST", body: JSON.stringify({ orgTemplateIdOrSlug, selectedSlotKeys }) },
    );
  },

  saveProjectAsOrgTemplate(
    projectId: string,
    input: { slug: string; name: string; description?: string },
  ) {
    return requestJson<{ template: OrgTemplate }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/save-as-org-template`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  listWorkItems(
    projectId: string,
    params?: {
      status?: WorkItemStatus | "all";
      lifecycleStage?: TaskLifecycleStage | "all";
      assigneeMemberId?: string;
      ownerMemberId?: string;
      unclaimedOnly?: boolean;
      itemType?: WorkItemType | "all";
      priority?: WorkItemPriority | "all";
      phaseName?: string;
      q?: string;
      includeArchived?: boolean;
      onlyArchived?: boolean;
    },
  ) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.lifecycleStage) qs.set("lifecycleStage", params.lifecycleStage);
    if (params?.assigneeMemberId) qs.set("assigneeMemberId", params.assigneeMemberId);
    if (params?.ownerMemberId) qs.set("ownerMemberId", params.ownerMemberId);
    if (params?.unclaimedOnly) qs.set("unclaimedOnly", "true");
    if (params?.itemType) qs.set("itemType", params.itemType);
    if (params?.priority) qs.set("priority", params.priority);
    if (params?.phaseName) qs.set("phaseName", params.phaseName);
    if (params?.q) qs.set("q", params.q);
    if (params?.includeArchived) qs.set("includeArchived", "true");
    if (params?.onlyArchived) qs.set("onlyArchived", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ items: WorkItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items${suffix}`,
    );
  },

  getWorkItemDetail(
    projectId: string,
    itemId: string,
    options?: { includeDiff?: boolean },
  ) {
    const qs = options?.includeDiff ? "?includeDiff=true" : "";
    return requestJson<WorkItemDetail>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}${qs}`,
    );
  },

  createWorkItem(projectId: string, input: Partial<CreateWorkItemInput> & { title: string }) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateWorkItem(projectId: string, itemId: string, patch: UpdateWorkItemInput) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  claimWorkItem(projectId: string, itemId: string, expectedVersion: number, memberId?: string) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/claim`,
      { method: "POST", body: JSON.stringify({ expectedVersion, memberId }) },
    );
  },

  unclaimWorkItem(projectId: string, itemId: string, expectedVersion: number) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/unclaim`,
      { method: "POST", body: JSON.stringify({ expectedVersion }) },
    );
  },

  assignWorkItem(projectId: string, itemId: string, expectedVersion: number, assigneeMemberId: string | null) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/assign`,
      { method: "POST", body: JSON.stringify({ expectedVersion, assigneeMemberId }) },
    );
  },

  transitionWorkItem(projectId: string, itemId: string, input: TransitionWorkItemInput) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/transition`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  answerWorkItemDecision(
    projectId: string,
    itemId: string,
    input: { choice?: string; freeText?: string },
  ) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/answer`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  archiveOrDeleteWorkItem(
    projectId: string,
    itemId: string,
    mode: "archive" | "permanent" = "archive",
    reason?: string,
  ) {
    const qs = new URLSearchParams({ mode });
    if (reason) qs.set("reason", reason);
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}?${qs.toString()}`,
      { method: "DELETE" },
    );
  },

  restoreWorkItem(projectId: string, itemId: string) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/restore`,
      { method: "POST" },
    );
  },

  dispatchTicketFromWorkItem(
    projectId: string,
    itemId: string,
    input?: { title?: string; mandate?: string; roleLabel?: string; taskType?: string },
  ) {
    return requestJson<{ item: WorkItem; ticketId: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/dispatch-ticket`,
      { method: "POST", body: JSON.stringify(input ?? {}) },
    );
  },

  addWorkItemChecklist(projectId: string, itemId: string, title: string) {
    return requestJson<{ checklist: WorkItemChecklistItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/checklists`,
      { method: "POST", body: JSON.stringify({ title }) },
    );
  },

  updateWorkItemChecklist(
    projectId: string,
    itemId: string,
    cid: string,
    patch: { title?: string; isDone?: boolean },
  ) {
    return requestJson<{ checklist: WorkItemChecklistItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/checklists/${encodeURIComponent(cid)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  deleteWorkItemChecklist(projectId: string, itemId: string, cid: string) {
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/checklists/${encodeURIComponent(cid)}`,
      { method: "DELETE" },
    );
  },

  addWorkItemDependency(
    projectId: string,
    itemId: string,
    dependsOnItemId: string,
    depType: WorkItemDepType = "finish_to_start",
    lagHours = 0,
  ) {
    return requestJson<{ dependency: WorkItemDependency }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/dependencies`,
      { method: "POST", body: JSON.stringify({ dependsOnItemId, depType, lagHours }) },
    );
  },

  removeWorkItemDependency(projectId: string, itemId: string, depId: string) {
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/dependencies/${encodeURIComponent(depId)}`,
      { method: "DELETE" },
    );
  },

  addWorkItemComment(projectId: string, itemId: string, bodyMd: string) {
    return requestJson<{ event: WorkItemEvent }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/events`,
      { method: "POST", body: JSON.stringify({ bodyMd }) },
    );
  },

  addWorkItemLink(projectId: string, itemId: string, kind: WorkItemLinkKind, ref: string) {
    return requestJson<{ link: WorkItemLink }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/links`,
      { method: "POST", body: JSON.stringify({ kind, ref }) },
    );
  },

  createWorkItemDecision(
    projectId: string,
    itemId: string,
    input: CreateTaskDecisionInput,
  ) {
    return requestJson<{ decision: TaskDecisionRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/decisions`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateWorkItemDecision(
    projectId: string,
    itemId: string,
    decisionId: string,
    input: UpdateTaskDecisionInput,
  ) {
    return requestJson<{ decision: TaskDecisionRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/decisions/${encodeURIComponent(decisionId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  },

  deleteWorkItemDecision(projectId: string, itemId: string, decisionId: string) {
    return requestJson<{ ok: true }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/decisions/${encodeURIComponent(decisionId)}`,
      { method: "DELETE" },
    );
  },

  promoteWorkItemDecision(
    projectId: string,
    itemId: string,
    decisionId: string,
    input?: PromoteTaskDecisionInput,
  ) {
    return requestJson<{
      decision: TaskDecisionRecord;
      docLink: TaskPublishedDocLink;
      knowledgeItem: ProjectKnowledgeItem;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/decisions/${encodeURIComponent(decisionId)}/promote`,
      { method: "POST", body: JSON.stringify(input ?? {}) },
    );
  },

  upsertWorkItemDocLink(
    projectId: string,
    itemId: string,
    input: UpsertWorkItemDocLinkInput,
  ) {
    return requestJson<{ docLink: TaskPublishedDocLink }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/doc-links`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  removeWorkItemDocLink(projectId: string, itemId: string, docPath: string) {
    return requestJson<{ ok: true; removed: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/doc-links?docPath=${encodeURIComponent(docPath)}`,
      { method: "DELETE" },
    );
  },

  linkSessionToWorkItem(
    projectId: string,
    itemId: string,
    sessionId: string,
    options?: Omit<LinkSessionToWorkItemInput, "sessionId">,
  ) {
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(itemId)}/link-session`,
      {
        method: "POST",
        body: JSON.stringify({ sessionId, ...(options ?? {}) }),
      },
    );
  },

  convertTicketToWorkItem(
    projectId: string,
    jobId: string,
    input?: ConvertSessionToWorkItemInput,
  ) {
    const hasInput = input !== undefined && Object.keys(input).length > 0;
    return requestJson<{ item: WorkItem }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-items/from-ticket/${encodeURIComponent(jobId)}`,
      hasInput
        ? { method: "POST", body: JSON.stringify(input) }
        : { method: "POST" },
    );
  },

  getProjectBoard(projectId: string, expandLinkedTickets = false) {
    return requestJson<{
      entries: BoardWorkEntry<WorkerJob, Task>[];
      workItems: WorkItem[];
      jobs: WorkerJob[];
      dagTasks: Task[];
      summary: {
        workItemCount: number;
        standaloneTicketCount: number;
        legacyDagTaskCount: number;
      };
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/board${expandLinkedTickets ? "?expandLinkedTickets=true" : ""}`,
    );
  },

  getProjectBoardTimeline(projectId: string) {
    return requestJson<BoardTimelineResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/board/timeline`,
    );
  },

  batchUpdateTimelineSchedule(projectId: string, input: BatchTimelineScheduleInput) {
    return requestJson<{
      updatedItems: WorkItem[];
      cascadedCount: number;
      timeline: BoardTimelineResponse;
    }>(`/api/projects/${encodeURIComponent(projectId)}/board/timeline/batch`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  // ==================== Phase 1B: Member Profile, Memory Freshness, Org Bus & Director Digest ====================

  getMemberProfile(projectId: string, memberId: string) {
    return requestJson<{
      member: Member;
      projectMember: ProjectOrgMember | null;
      profile: BotProfile | null;
      isDirector: boolean;
      latestRevision: BotProfileRevision | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/profile`,
    );
  },

  updateMemberProfile(projectId: string, memberId: string, input: UpdateBotProfileInput) {
    return requestJson<{ profile: BotProfile; revision: BotProfileRevision }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/profile`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  },

  listMemberProfileRevisions(projectId: string, memberId: string) {
    return requestJson<{ revisions: BotProfileRevision[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/profile/revisions`,
    );
  },

  rollbackMemberProfile(
    projectId: string,
    memberId: string,
    targetVersion: number,
    reason?: string,
  ) {
    return requestJson<{ profile: BotProfile; revision: BotProfileRevision }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/profile/rollback`,
      { method: "POST", body: JSON.stringify({ targetVersion, reason }) },
    );
  },

  listMemberMemoryFacts(
    projectId: string,
    memberId: string,
    params?: { scope?: string; state?: string; q?: string; topicKey?: string },
  ) {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set("scope", params.scope);
    if (params?.state) qs.set("state", params.state);
    if (params?.q) qs.set("q", params.q);
    if (params?.topicKey) qs.set("topicKey", params.topicKey);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ facts: MemberMemoryFact[]; summary: MemoryFreshnessSummary }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts${suffix}`,
    );
  },

  createMemberMemoryFact(projectId: string, memberId: string, input: CreateMemoryFactInput) {
    return requestJson<{
      fact: MemberMemoryFact;
      action: "added" | "refreshed" | "superseded" | "flagged_review";
      reroutedScope?: "project";
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateMemberMemoryFact(
    projectId: string,
    memberId: string,
    factId: string,
    input: UpdateMemoryFactInput,
  ) {
    return requestJson<{ fact: MemberMemoryFact }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts/${encodeURIComponent(factId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  },

  verifyMemberMemoryFact(projectId: string, memberId: string, factId: string) {
    return requestJson<{ fact: MemberMemoryFact }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts/${encodeURIComponent(factId)}/verify`,
      { method: "POST" },
    );
  },

  pinMemberMemoryFact(projectId: string, memberId: string, factId: string, pinned: boolean) {
    return requestJson<{ fact: MemberMemoryFact }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts/${encodeURIComponent(factId)}/pin`,
      { method: "POST", body: JSON.stringify({ pinned }) },
    );
  },

  forgetMemberMemoryFact(projectId: string, memberId: string, factId: string, reason?: string) {
    return requestJson<{ fact: MemberMemoryFact }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts/${encodeURIComponent(factId)}/forget`,
      { method: "POST", body: JSON.stringify({ reason }) },
    );
  },

  restoreMemberMemoryFact(projectId: string, memberId: string, factId: string) {
    return requestJson<{ fact: MemberMemoryFact }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/facts/${encodeURIComponent(factId)}/restore`,
      { method: "POST" },
    );
  },

  listMemberMemoryTopics(projectId: string, memberId: string) {
    return requestJson<{ topics: MemberMemoryTopic[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/topics`,
    );
  },

  upsertMemberMemoryTopic(projectId: string, memberId: string, input: CreateMemoryTopicInput) {
    return requestJson<{ topic: MemberMemoryTopic }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/topics`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateMemberMemoryTopic(
    projectId: string,
    memberId: string,
    topicId: string,
    input: UpdateMemoryTopicInput,
  ) {
    return requestJson<{ topic: MemberMemoryTopic }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/topics/${encodeURIComponent(topicId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  },

  listMemberMemoryJournal(projectId: string, memberId: string, monthKey?: string) {
    const qs = monthKey ? `?monthKey=${encodeURIComponent(monthKey)}` : "";
    return requestJson<{ entries: MemberMemoryJournalEntry[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/journal${qs}`,
    );
  },

  listMemberMemoryAudit(projectId: string, memberId: string) {
    return requestJson<{ entries: MemberMemoryAuditEntry[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/audit`,
    );
  },

  compactMemberMemory(projectId: string, memberId: string) {
    return requestJson<{
      dedupedCount: number;
      archivedStaleCount: number;
      backfilledJournalCount: number;
      proposalsCreated: MemoryCompactionProposal[];
      mirrorWritten: boolean;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/compact`,
      { method: "POST" },
    );
  },

  listMemberMemoryProposals(projectId: string, memberId: string, status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return requestJson<{ proposals: MemoryCompactionProposal[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/proposals${qs}`,
    );
  },

  decideMemberMemoryProposal(
    projectId: string,
    memberId: string,
    proposalId: string,
    decision: "approved" | "rejected",
  ) {
    return requestJson<{ proposal: MemoryCompactionProposal }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/proposals/${encodeURIComponent(proposalId)}/decide`,
      { method: "POST", body: JSON.stringify({ decision }) },
    );
  },

  exportMemberMemory(projectId: string, memberId: string) {
    return requestJson<MemberMemoryExportBundle>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/export`,
    );
  },

  importMemberMemory(projectId: string, memberId: string, bundle: unknown) {
    return requestJson<{
      importedFacts: MemberMemoryFact[];
      rejected: Array<{ text: string; code: string; message: string }>;
      importedTopics: MemberMemoryTopic[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/import`,
      { method: "POST", body: JSON.stringify(bundle) },
    );
  },

  mirrorMemberMemoryToWorkspace(projectId: string, memberId: string) {
    return requestJson<{ written: boolean; targetDir: string | null; files: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/memory/mirror`,
      { method: "POST" },
    );
  },

  listOrgThreads(projectId: string) {
    return requestJson<{ threads: DynamicGroupOrgThread[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads`,
    );
  },

  createOrgThread(projectId: string, input: CreateOrgThreadInput) {
    return requestJson<{ thread: DynamicGroupOrgThread }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  listOrgThreadMessages(
    projectId: string,
    threadId: string,
    options?: { limit?: number; beforeCursor?: string },
  ) {
    const params = new URLSearchParams();
    if (options?.limit !== undefined && Number.isFinite(options.limit)) {
      params.set("limit", String(Math.floor(options.limit)));
    }
    if (options?.beforeCursor?.trim()) {
      params.set("beforeCursor", options.beforeCursor.trim());
    }
    const qs = params.toString();
    return requestJson<{ thread: DynamicGroupOrgThread; messages: OrgMessage[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads/${encodeURIComponent(threadId)}/messages${qs ? `?${qs}` : ""}`,
    );
  },

  listGlobalOrgMembers() {
    return requestJson<{
      members: ProjectOrgMember[];
      effectivePermissions?: Record<string, boolean>;
    }>("/api/org/global/members");
  },

  createGlobalOrgMember(input: {
    templateIdOrSlug?: string;
    kind?: "human" | "bot";
    displayName?: string;
    title?: string;
    orgRole?: string;
    userId?: string | null;
    avatar?: Record<string, unknown>;
    behaviorProfile?: string;
    charterMd?: string;
    neverRules?: string[];
    readScope?: Record<string, unknown>;
    turnModelPrefs?: Record<string, unknown>;
    dispatchPrefs?: Record<string, unknown>;
    autonomy?: string;
    budget?: Record<string, unknown>;
    permissions?: Record<string, boolean>;
    overrides?: Record<string, unknown>;
  }) {
    return requestJson<{ member: ProjectOrgMember }>("/api/org/global/members", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  removeGlobalOrgMember(memberId: string) {
    return requestJson<{ ok: true }>(
      `/api/org/global/members/${encodeURIComponent(memberId)}`,
      { method: "DELETE" },
    );
  },

  postOrgThreadMessage(
    projectId: string,
    threadId: string,
    input: PostOrgMessageInput & {
      mode?: ChatInteractionMode;
      attachmentIds?: string[];
      quotes?: ChatQuote[];
      missionId?: string | null;
    },
  ) {
    return requestJson<{
      message: OrgMessage;
      deliveries: OrgDelivery[];
      deduplicated: boolean;
      missionId?: string;
      fastPath?: boolean;
      explorePlan?: unknown;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads/${encodeURIComponent(threadId)}/messages`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  actOnOrgDelivery(
    messageId: string,
    action: "read" | "act" | "dismiss",
    expectedVersion?: number,
  ) {
    return requestJson<{ delivery: OrgDelivery }>(
      `/api/org/deliveries/${encodeURIComponent(messageId)}/${action}`,
      { method: "POST", body: JSON.stringify({ expectedVersion }) },
    );
  },

  markAllOrgDeliveriesRead(projectId?: string) {
    return requestJson<{ ok: true; updatedCount: number }>("/api/org/deliveries/mark-all-read", {
      method: "POST",
      body: JSON.stringify({ projectId }),
    });
  },

  markOrgThreadRead(projectId: string, threadId: string) {
    return requestJson<{ ok: true; updatedCount: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads/${encodeURIComponent(threadId)}/read`,
      { method: "POST", body: "{}" },
    );
  },

  getDirectorDailyDigest(projectId: string, windowHours?: number) {
    const qs = windowHours ? `?windowHours=${encodeURIComponent(String(windowHours))}` : "";
    return requestJson<{ digest: DirectorDailyDigest }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/director/digest${qs}`,
    );
  },

  deliverDirectorDailyDigest(projectId: string, force = true) {
    return requestJson<{
      digest: DirectorDailyDigest;
      delivered: boolean;
      message: OrgMessage | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/org/director/digest/deliver`, {
      method: "POST",
      body: JSON.stringify({ force }),
    });
  },

  // ==================== Phase 2: Org Graph, Proposals, Bot Turns, Costs & Guardrails ====================

  getProjectOrgGraph(projectId: string) {
    return requestJson<OrgGraphResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/org/graph`,
    );
  },

  updateMemberReporting(
    projectId: string,
    memberId: string,
    reportsToMemberId: string | null,
  ) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/reporting`,
      { method: "PATCH", body: JSON.stringify({ reportsToMemberId }) },
    );
  },

  setBotMemberPaused(
    projectId: string,
    memberId: string,
    paused: boolean,
    reason?: string | null,
  ) {
    return requestJson<{ ok: true; profile: BotProfile | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/pause`,
      { method: "POST", body: JSON.stringify({ paused, reason: reason ?? null }) },
    );
  },

  listOrgMemberProposals(
    projectId: string,
    status?: "pending" | "approved" | "rejected" | "canceled",
  ) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return requestJson<{ proposals: OrgMemberProposal[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/proposals${qs}`,
    );
  },

  createOrgMemberProposal(projectId: string, input: CreateOrgMemberProposalInput) {
    return requestJson<{ proposal: OrgMemberProposal }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/proposals`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  decideOrgMemberProposal(
    projectId: string,
    proposalId: string,
    input: DecideOrgMemberProposalInput,
  ) {
    return requestJson<{
      proposal: OrgMemberProposal;
      createdMember?: ProjectOrgMember | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/proposals/${encodeURIComponent(proposalId)}/decide`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  listProjectBotTurns(projectId: string, limit = 50) {
    return requestJson<{
      turns: BotTurn[];
      pool: {
        studioActive: number;
        studioMax?: number | null;
        projectActive: number;
        projectMax?: number | null;
      };
    }>(`/api/projects/${encodeURIComponent(projectId)}/org/turns?limit=${encodeURIComponent(String(limit))}`);
  },

  listMemberBotTurns(projectId: string, memberId: string, limit = 50) {
    return requestJson<{ turns: BotTurn[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/turns?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getBotTurnDetail(projectId: string, turnId: string) {
    return requestJson<{ turn: BotTurn }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/turns/${encodeURIComponent(turnId)}`,
    );
  },

  triggerBotTurn(
    projectId: string,
    memberId: string,
    input?: { prompt?: string; workItemId?: string; idempotencyKey?: string },
  ) {
    return requestJson<{
      turn: BotTurn;
      held: boolean;
      heldReason: string | null;
      deduplicated: boolean;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/turns/trigger`,
      { method: "POST", body: JSON.stringify(input ?? {}) },
    );
  },

  getProjectOrgCosts(projectId: string, windowDays = 7) {
    return requestJson<OrgProjectCostSummary>(
      `/api/projects/${encodeURIComponent(projectId)}/org/costs?windowDays=${encodeURIComponent(String(windowDays))}`,
    );
  },

  getProjectOrgGuardrails(projectId: string, limit = 50) {
    return requestJson<{ config: OrgGuardrailConfig; events: OrgGuardrailEvent[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/guardrails?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  // Phase 3: Cross-project studio members, automations, external channels & bridge tokens
  listStudioMembers(params?: {
    sharedOnly?: boolean;
    kind?: "human" | "bot" | "agent" | "pipeline";
    q?: string;
    includeInactive?: boolean;
  }) {
    const qs = new URLSearchParams();
    if (params?.sharedOnly) qs.set("sharedOnly", "true");
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.q?.trim()) qs.set("q", params.q.trim());
    if (params?.includeInactive) qs.set("includeInactive", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ members: StudioDirectoryMember[] }>(`/api/org/studio-members${suffix}`);
  },

  createStudioMember(input: CreateStudioMemberInput) {
    return requestJson<{ member: StudioDirectoryMember }>("/api/org/studio-members", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateStudioMember(memberId: string, patch: UpdateStudioMemberInput) {
    return requestJson<{ member: StudioDirectoryMember }>(
      `/api/org/studio-members/${encodeURIComponent(memberId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  attachStudioMemberToProject(projectId: string, input: AttachStudioMemberToProjectInput) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/attach`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateProjectMemberBinding(
    projectId: string,
    memberId: string,
    patch: UpdateProjectMemberBindingInput,
  ) {
    return requestJson<{ member: ProjectOrgMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/binding`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  detachProjectMemberBinding(projectId: string, memberId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/members/${encodeURIComponent(memberId)}/binding`,
      { method: "DELETE" },
    );
  },

  listProjectAutomations(projectId: string) {
    return requestJson<{ automations: OrgMemberAutomation[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations`,
    );
  },

  createProjectAutomation(projectId: string, input: CreateOrgAutomationInput) {
    return requestJson<{ automation: OrgMemberAutomation }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateProjectAutomation(
    projectId: string,
    automationId: string,
    patch: UpdateOrgAutomationInput,
  ) {
    return requestJson<{ automation: OrgMemberAutomation }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations/${encodeURIComponent(automationId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  deleteProjectAutomation(projectId: string, automationId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations/${encodeURIComponent(automationId)}`,
      { method: "DELETE" },
    );
  },

  triggerProjectAutomation(projectId: string, automationId: string) {
    return requestJson<{ run: OrgAutomationRun | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations/${encodeURIComponent(automationId)}/trigger`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },

  listProjectAutomationRuns(projectId: string, automationId: string, limit = 30) {
    return requestJson<{ runs: OrgAutomationRun[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/automations/${encodeURIComponent(automationId)}/runs?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  listExternalChannels(projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return requestJson<{ bindings: ExternalChannelBinding[] }>(`/api/org/channels${qs}`);
  },

  createExternalChannel(input: CreateExternalChannelBindingInput) {
    return requestJson<{ binding: ExternalChannelBinding }>("/api/org/channels", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateExternalChannel(bindingId: string, patch: UpdateExternalChannelBindingInput) {
    return requestJson<{ binding: ExternalChannelBinding }>(
      `/api/org/channels/${encodeURIComponent(bindingId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  deleteExternalChannel(bindingId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/org/channels/${encodeURIComponent(bindingId)}`,
      { method: "DELETE" },
    );
  },

  testExternalChannel(bindingId: string) {
    return requestJson<{ delivery: ExternalChannelDelivery }>(
      `/api/org/channels/${encodeURIComponent(bindingId)}/test`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },

  listExternalChannelDeliveries(bindingId: string, limit = 20) {
    return requestJson<{ deliveries: ExternalChannelDelivery[] }>(
      `/api/org/channels/${encodeURIComponent(bindingId)}/deliveries?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  listOrgBridgeTokens(projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return requestJson<{ tokens: OrgBridgeTokenSummary[] }>(`/api/org/bridge/tokens${qs}`);
  },

  createOrgBridgeToken(input: CreateOrgBridgeTokenInput) {
    return requestJson<{ token: string; summary: OrgBridgeTokenSummary }>(
      "/api/org/bridge/tokens",
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  revokeOrgBridgeToken(tokenId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/org/bridge/tokens/${encodeURIComponent(tokenId)}`,
      { method: "DELETE" },
    );
  },

  // ==================== Unified Scheduling Phase 3: Member Agents, Dynamic Groups, Missions & Runtime Config ====================

  listMemberAgents(
    projectId: string,
    memberId: string,
    query?: Partial<MemberAgentListQuery>,
  ) {
    const qs = new URLSearchParams();
    if (query?.status?.trim()) qs.set("status", query.status.trim());
    if (query?.missionId?.trim()) qs.set("missionId", query.missionId.trim());
    if (typeof query?.includeArchived === "boolean") {
      qs.set("includeArchived", query.includeArchived ? "true" : "false");
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{
      projectId: string;
      memberId: string;
      agents: MemberAgentRecord[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/agents${suffix}`,
    );
  },

  spawnMemberAgents(
    projectId: string,
    memberId: string,
    input: SpawnMemberAgentsInput,
  ) {
    return requestJson<SpawnMemberAgentsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}/agents`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  createDynamicGroup(projectId: string, input: OrgCreateGroupInput) {
    return requestJson<CreateDynamicGroupResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/org/groups/dynamic`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  concludeDynamicGroup(
    projectId: string,
    threadId: string,
    input: ConcludeDynamicGroupInput,
  ) {
    return requestJson<ConcludeDynamicGroupResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/org/threads/${encodeURIComponent(threadId)}/conclude`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  listProjectMissions(projectId: string, opts?: ListProjectMissionsOptions) {
    const qs = new URLSearchParams();
    if (opts?.status && opts.status !== "all") qs.set("status", opts.status);
    if (opts?.ownerMemberId?.trim()) {
      qs.set("ownerMemberId", opts.ownerMemberId.trim());
    }
    if (typeof opts?.limit === "number" && Number.isFinite(opts.limit)) {
      qs.set("limit", String(Math.floor(opts.limit)));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ missions: SupervisorMission[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/missions${suffix}`,
    );
  },

  getProjectMission(projectId: string, missionId: string) {
    return requestJson<ProjectMissionDetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/org/missions/${encodeURIComponent(missionId)}`,
    );
  },

  createProjectMission(projectId: string, input: CreateProjectMissionInput) {
    return requestJson<{ mission: SupervisorMission }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/missions`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  updateProjectMission(
    projectId: string,
    missionId: string,
    patch: { status: SupervisorMission["status"] },
  ) {
    return requestJson<{ mission: SupervisorMission }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/missions/${encodeURIComponent(missionId)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  getProjectRuntimeConfig(projectId: string) {
    return requestJson<{ runtimeConfig: ResolvedProjectRuntimeConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/runtime-config`,
    );
  },

  updateProjectRuntimeConfig(
    projectId: string,
    patch: UpdateProjectRuntimeConfigPatch,
  ) {
    return requestJson<{ runtimeConfig: ResolvedProjectRuntimeConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/org/runtime-config`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },
};

export type DynamicGroupOrgThread = OrgThread & Partial<DynamicGroupMeta>;

export type {
  AutoGroupPolicyMode,
  DelegationPolicyMode,
  DynamicGroupMeta,
  DynamicGroupStatus,
  MemberAgentListQuery,
  MemberAgentSpawnInput,
  MemberRuntimeTokenPolicy,
  OrgConcludeGroupInput,
  OrgCreateGroupInput,
  ProjectOrgRuntimeConfig,
  SummaryCadenceMode,
  SupervisorMission,
  SupervisorMissionStatus,
  TokenEconomyMode,
  ConvertSessionToWorkItemInput,
  LinkSessionToWorkItemInput,
  SessionPurpose,
  WorkItemReviewPolicy,
  WorkItemSessionStats,
};

export interface MemberAgentRecord {
  ticketId: string;
  title: string;
  status: StudioGlobalTicketStatus;
  roleLabel: string;
  taskType: string | null;
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  ownerMemberId: string | null;
  itemId: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  missionId: string | null;
  batchId: string | null;
  dependsOnTicketIds: string[];
  dependencyProgress: TicketDependencyProgress | null;
  liveActivity: Partial<WorkerLiveActivity> | null;
  recovery?: TicketRecoveryInfo | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  workspaceMode?: WorkspaceModeV2 | null;
  reportSummary: {
    reportType: string | null;
    executiveSummary: string;
    updatedAt: number;
  } | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export type SpawnMemberAgentItemInput = MemberAgentSpawnInput & {
  localKey?: string;
  dependsOnKeys?: string[];
  dependencySpec?: Partial<TicketDependencySpec>;
};

export type SpawnMemberAgentsInput =
  | SpawnMemberAgentItemInput
  | {
      missionId?: string | null;
      batchId?: string;
      items: SpawnMemberAgentItemInput[];
    };

export interface SpawnMemberAgentsResponse {
  batchId: string;
  missionId: string | null;
  memberId: string;
  ticketId?: string;
  tickets: Array<{
    ticketId: string;
    title: string;
    status: StudioGlobalTicketStatus;
    itemId: string | null;
    dependsOnTicketIds?: string[];
    roleLabel?: string;
    taskType?: string | null;
    ownerMemberId?: string | null;
  }>;
}

export interface CreateDynamicGroupResponse {
  thread: DynamicGroupOrgThread;
  initialMessage: OrgMessage | null;
  deliveries: OrgDelivery[];
}

export interface ConcludeDynamicGroupInput {
  summaryMd: OrgConcludeGroupInput["summaryMd"];
  archive?: OrgConcludeGroupInput["archive"];
  missionId?: OrgConcludeGroupInput["missionId"];
}

export interface ConcludeDynamicGroupResponse {
  thread: DynamicGroupOrgThread;
  summaryMd: string;
  parentMessageId: string | null;
  alreadyConcluded: boolean;
}

export interface ListProjectMissionsOptions {
  status?: SupervisorMissionStatus | "all";
  ownerMemberId?: string;
  limit?: number;
}

export interface CreateProjectMissionInput {
  title: string;
  originalRequestText?: string;
  ownerMemberId?: string;
  originThreadId?: string | null;
  originMessageId?: string | null;
  status?: SupervisorMissionStatus;
  delegationMode?: DelegationPolicyMode;
  summaryCadence?: SummaryCadenceMode;
  tokenEconomyMode?: TokenEconomyMode;
}

export interface ProjectMissionDetailResponse {
  mission: SupervisorMission;
  tickets: Array<{
    id: string;
    title: string;
    status: string;
    ownerMemberId: string | null;
    itemId: string | null;
    batchId: string | null;
    summary: string;
    updatedAt: number;
  }>;
  workItems: Array<{
    id: string;
    number: number;
    title: string;
    status: string;
    ownerMemberId: string | null;
    assigneeMemberId: string | null;
    updatedAt: number;
  }>;
  dynamicGroups: Array<{
    id: string;
    title: string;
    groupStatus: string;
    concludedAt: number | null;
    updatedAt: number;
  }>;
}

export interface ResumeTicketRecoveryInput {
  mode: "auth_recovered" | "retry_now" | "upgrade_workspace";
  targetWorkspaceMode?: WorkspaceModeV2;
}

export interface ResumeTicketRecoveryResponse {
  ok?: boolean;
  ticketId?: string;
  phase?: ExecutionPhase;
  telemetry?: ExecutionTelemetry | null;
  ticket?: SchedulingTicket | null;
}

export interface ResolvedProjectRuntimeConfig {
  projectId: string;
  tokenEconomyMode: TokenEconomyMode;
  delegationMode: DelegationPolicyMode;
  autoGroupMode: AutoGroupPolicyMode;
  summaryCadence: SummaryCadenceMode;
  workspacePolicy?: WorkspacePolicyConfig | null;
  overrides: ProjectOrgRuntimeConfig;
  policy: MemberRuntimeTokenPolicy;
  updatedAt: number;
}

export interface UpdateProjectRuntimeConfigPatch {
  tokenEconomyMode?: TokenEconomyMode | null;
  delegationMode?: DelegationPolicyMode | null;
  autoGroupMode?: AutoGroupPolicyMode | null;
  summaryCadence?: SummaryCadenceMode | null;
  workspacePolicy?: WorkspacePolicyConfig | null;
}
