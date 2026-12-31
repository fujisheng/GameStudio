import type {
  BlindReviewResult,
  BotAutonomyLevel,
  DispatchActivityId,
  ExploreOpenQuestion,
  ExplorePlan,
  ExploreTodoTask,
  GlobalCoordAddProjectMemberArgs,
  GlobalCoordBootstrapTeamArgs,
  GlobalCoordCreateProjectArgs,
  GlobalCoordGetTicketReportArgs,
  GlobalCoordListCapabilitiesArgs,
  GlobalCoordListMemberTemplatesArgs,
  GlobalCoordReadHistoryArgs,
  GlobalCoordRequestStatusArgs,
  GlobalCoordRetryTicketArgs,
  GlobalCoordUpdateProjectStatusArgs,
  GlobalRouteDecisionItem,
  ModelCapabilityId,
  OutputLanguage,
  ProducerUtterance,
  ProjectEngineType,
  SchedulingTaskType,
  TaskDifficulty,
  TaskReportPayload,
} from "@gamestudio/protocol";
import type { SchedulingEngine } from "../scheduling-engine.js";
import type { MergeQueueService } from "../merge-queue-service.js";
import type { GlobalRouteDecisionResult, RouteDecisionItem } from "../types.js";
import type { SessionRole } from "../runtime-driver.js";
import type {
  StudioPluginAgentCallerContext,
  StudioPluginMcpCallerContext,
} from "../../plugins/types.js";
import type { WorkerStreamStore } from "../worker-stream-store.js";
import type { WorkspaceToolHandlerDeps } from "./handlers-workspace.js";

export interface ScopedMcpTokenRecord {
  token: string;
  role: SessionRole;
  projectId: string;
  allowedProjectIds?: Set<string> | null;
  authorUserId?: string | null;
  canManageProjects?: boolean;
  allowedWorkspaceRoot?: string | null;
  isLocalCli?: boolean;
  ticketId?: string;
  assignmentId?: string;
  memberId?: string;
  botTurnId?: string;
  onBehalfOfMemberId?: string | null;
  onBehalfOfUserId?: string | null;
  readScopeTier?: "R0" | "R1" | "R2";
  botAutonomy?: BotAutonomyLevel | null;
  canCreateGroup?: boolean;
  triggerThreadId?: string | null;
  triggerMessageId?: string | null;
  triggerIsPrivateDm?: boolean;
  hopCount?: number;
  workItemId?: string | null;
  traceId?: string | null;
  rootSpanId?: string | null;
  createdAt: number;
}
export type ScopedAgentTokenRecord = ScopedMcpTokenRecord;

export interface SchedulingMcpCallbacks {
  onCoordAskUser?: (input: {
    projectId: string;
    question: string;
    options: string[];
  }) => Promise<{ messageId: string }> | { messageId: string };
  onCoordReply?: (input: {
    projectId: string;
    text: string;
  }) => Promise<void> | void;
  onCoordRequestStatus?: (input: {
    projectId: string;
    ticketId: string;
  }) =>
    | Promise<{ asked: boolean; detail: string; reason?: string; latestReportAvailable?: boolean }>
    | { asked: boolean; detail: string; reason?: string; latestReportAvailable?: boolean };
  onCoordRoute?: (input: {
    projectId: string;
    decisions: RouteDecisionItem[];
  }) => void;
  onValidateDispatchTargetAndTags?: (input: {
    providerId?: string | null;
    modelId?: string | null;
    requiredTags?: ReadonlyArray<ModelCapabilityId>;
    requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  }) => { ok: true } | { ok: false; code: string; message: string };
  onGlobalCoordListProjects?: (input: {
    allowedProjectIds: Set<string> | null;
  }) => Array<{
    projectId: string;
    name: string;
    slug: string;
    engineType: string;
    status: string;
    activeWorkersCount: number;
    pendingDecisionCount: number;
    activeGoal: string;
    latestDigest: string;
  }>;
  onGlobalCoordGetProjectDigest?: (input: {
    projectId: string;
    allowedProjectIds: Set<string> | null;
  }) => {
    projectId: string;
    name: string;
    engineType: string;
    constraintsExcerpt: string;
    stateDigestExcerpt: string;
  };
  onGlobalCoordProjectExists?: (projectId: string) => boolean;
  onGlobalCoordReadProducerContext?: (triggerId: string) => string[];
  onGlobalCoordReadRecentProducerContext?: (
    triggerId?: string,
    allowedProjectIds?: Set<string> | null,
  ) => string[];
  onGlobalCoordReadProducerUtterances?: (triggerId: string) => ProducerUtterance[];
  onGlobalCoordReadHistory?: (
    input: GlobalCoordReadHistoryArgs & {
      allowedProjectIds: Set<string> | null;
    },
  ) => {
    messages: Array<{
      id: string;
      role: string;
      kind: string;
      status: string;
      contentMd: string;
      decisionChoice: string | null;
      createdProject?: {
        id: string;
        name: string;
        slug?: string;
        engineType?: string;
      } | null;
      createdAt: number;
    }>;
    hasMore: boolean;
    totalMatched: number;
  };
  onGlobalCoordRoute?: (input: {
    decisions: GlobalRouteDecisionItem[];
    results: GlobalRouteDecisionResult[];
    replyText?: string;
  }) => void;
  onGlobalCoordAskUser?: (input: {
    question: string;
    options: string[];
    kind?: "project_disambiguation" | "clarification";
    allowedProjectIds?: Set<string> | null;
  }) => Promise<{ messageId: string }> | { messageId: string };
  onGlobalCoordReply?: (input: {
    text: string;
  }) => Promise<void> | void;
  onGlobalCoordCreateProject?: (
    input: GlobalCoordCreateProjectArgs & {
      authorUserId?: string | null;
      allowedProjectIds: Set<string> | null;
    },
  ) => Promise<{
    created: boolean;
    needsConfirmation?: boolean;
    messageId?: string;
    projectId?: string;
    slug?: string;
    name?: string;
    engineType?: string;
    workspacePath?: string | null;
    autoStarted?: boolean;
    nextStep?: string;
  }>;
  onGlobalCoordUpdateProjectStatus?: (
    input: GlobalCoordUpdateProjectStatusArgs,
  ) => Promise<{
    ok: boolean;
    projectId: string;
    name: string;
    previousStatus: string;
    status: string;
  }> | {
    ok: boolean;
    projectId: string;
    name: string;
    previousStatus: string;
    status: string;
  };
  onGlobalCoordGetStudioHealth?: (input: {
    allowedProjectIds: Set<string> | null;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onGlobalCoordListCapabilities?: (
    input: GlobalCoordListCapabilitiesArgs & {
      allowedProjectIds: Set<string> | null;
    },
  ) => Promise<{ capabilities: Array<Record<string, unknown>> }> | {
    capabilities: Array<Record<string, unknown>>;
  };
  onGlobalCoordGetTicketReport?: (
    input: GlobalCoordGetTicketReportArgs,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onGlobalCoordRetryTicket?: (
    input: GlobalCoordRetryTicketArgs,
  ) => Promise<{ ok: boolean; ticketId: string; projectId: string; status: string }>;
  onGlobalCoordRequestStatus?: (
    input: GlobalCoordRequestStatusArgs,
  ) =>
    | Promise<{ asked: boolean; detail: string; reason?: string; latestReportAvailable?: boolean }>
    | { asked: boolean; detail: string; reason?: string; latestReportAvailable?: boolean };
  onGlobalCoordListMemberTemplates?: (
    input: GlobalCoordListMemberTemplatesArgs & {
      allowedProjectIds: Set<string> | null;
    },
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onGlobalCoordAddProjectMember?: (
    input: GlobalCoordAddProjectMemberArgs & {
      authorUserId?: string | null;
      allowedProjectIds: Set<string> | null;
    },
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onGlobalCoordBootstrapTeam?: (
    input: GlobalCoordBootstrapTeamArgs & {
      authorUserId?: string | null;
      allowedProjectIds: Set<string> | null;
    },
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onWorkerReport?: (input: {
    projectId: string;
    ticketId: string;
    state: string;
    summary: string;
    humanAction?: string | null;
    taskReport?: TaskReportPayload;
  }) => Promise<void> | void;
  onWorkerInputsRead?: (input: {
    projectId: string;
    ticketId: string;
    triggerIds: string[];
  }) => void;
  onWorkerHandback?: (input: {
    projectId: string;
    ticketId: string;
    triggerId: string;
    reason: string;
  }) => void;
  onWorkerRequestMerge?: (input: {
    projectId: string;
    ticketId: string;
    summary: string;
    verificationEvidence?: string;
    taskReport?: TaskReportPayload;
  }) => Promise<void> | void;
  onWorkerConsultPeer?: (input: {
    projectId: string;
    ticketId: string;
    assignmentId?: string;
    question: string;
    targetProviderId?: string;
    targetModelId?: string;
    targetTaskType?: SchedulingTaskType;
    targetActivity?: DispatchActivityId;
    requiredCapabilities?: ModelCapabilityId[];
    focusFiles?: string[];
    screenshotPaths?: string[];
    includeTicketImages?: boolean;
  }) => Promise<{
    interactionId: string;
    providerId: string;
    modelId: string | null;
    advice: string;
  }>;
  onWorkerRequestReview?: (input: {
    projectId: string;
    ticketId: string;
    assignmentId?: string;
    summary?: string;
    focusAreas?: string[];
    targetProviderId?: string;
    targetModelId?: string;
    requiredCapabilities?: ModelCapabilityId[];
    visualReview?: boolean;
    screenshotPaths?: string[];
  }) => Promise<BlindReviewResult>;
  onWorkerDelegateStage?: (input: {
    projectId: string;
    ticketId: string;
    assignmentId?: string;
    handoffSummary: string;
    nextStageMandate: string;
    targetTaskType?: SchedulingTaskType;
    targetActivity?: DispatchActivityId;
    difficulty?: TaskDifficulty;
    requiredCapabilities?: ModelCapabilityId[];
    targetProviderId?: string;
    targetModelId?: string;
  }) => Promise<{
    interactionId: string;
    targetProviderId: string;
    targetModelId: string;
  }>;
  onIntegratorResolved?: (input: {
    projectId: string;
    ticketId: string;
    summary: string;
    conflictCategory?: "non_functional" | "gate_failure";
  }) => void;
  onIntegratorEscalate?: (input: {
    projectId: string;
    ticketId: string;
    reason: string;
    conflictType?:
      | "functional_conflict"
      | "needs_escalation"
      | "technical_unresolved";
    functionalConflictPoints?: Array<{
      featureArea: string;
      incomingBehavior: string;
      mainlineBehavior: string;
      tradeOff?: string;
    }>;
    attemptedSteps?: string;
    recommendedAction?: string;
  }) => void;
  onExplorerUpdatePlan?: (input: {
    projectId: string;
    planId?: string;
    title: string;
    summary?: string;
    proposalMd?: string;
    openQuestions?: ExploreOpenQuestion[];
    changeSummary?: string;
    resolvedAnnotationIds?: string[];
    status?: "exploring" | "ready";
    lane?: "L3_tech_explore" | "L3_visual_anchor";
    goals?: string[];
    nonGoals?: string[];
    lockedDecisions?: string[];
    defaultAssumptions?: string[];
    visualAnchorRefs?: string[];
    previewHtmlPath?: string | null;
    acceptanceCriteria?: string[];
    tasks?: ExploreTodoTask[];
  }) => Promise<{ plan: ExplorePlan }> | { plan: ExplorePlan };
  onExplorerAskUser?: (input: {
    projectId: string;
    planId?: string;
    question: string;
    options: string[];
  }) => Promise<{ messageId: string; planId?: string }> | { messageId: string; planId?: string };
  onExplorerReply?: (input: {
    projectId: string;
    text: string;
  }) => Promise<void> | void;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type PluginMcpRpcHandler = (
  body: Record<string, unknown>,
  caller?: StudioPluginMcpCallerContext,
) => Promise<Record<string, unknown> | null>;

/** 通用插件 MCP 服务提供方（严格禁止向总控角色暴露，严守 CONSTRAINTS §5） */
export interface PluginMcpProvider {
  pluginId: string;
  serverName: string;
  allowedRoles: ReadonlySet<SessionRole>;
  engineTypes?: ReadonlyArray<ProjectEngineType>;
  isEnabled: () => boolean;
  handleRpc: PluginMcpRpcHandler;
  getPromptHint?: (role: SessionRole) => string | null;
}

/** 通用插件 Agent CLI RPC 提供方（严格禁止向总控与无 Shell 探索角色暴露） */
export interface PluginAgentCliProvider {
  pluginId: string;
  routeName: string;
  commandName: string;
  allowedRoles: ReadonlySet<SessionRole>;
  engineTypes?: ReadonlyArray<ProjectEngineType>;
  isPluginActive: () => boolean;
  isEnabled: () => boolean;
  handleAgentRpc: (
    body: Record<string, unknown>,
    caller: StudioPluginAgentCallerContext,
  ) => Promise<Record<string, unknown>>;
  getPromptHint?: (role: SessionRole) => string | null;
  resolveBinDir?: () => string | null;
  buildEnv?: (params: {
    endpoint: string;
    socketPath: string | null;
    token: string;
    role: SessionRole;
    projectId: string;
    ticketId?: string;
    assignmentId?: string;
  }) => Record<string, string>;
}

export interface SchedulingMcpGatewayDeps {
  engine: SchedulingEngine;
  mergeQueue: MergeQueueService;
  streamStore?: WorkerStreamStore;
  callbacks?: SchedulingMcpCallbacks;
  getOutputLanguage?: () => OutputLanguage;
  dataDir?: string;
  workspaceManager?: WorkspaceToolHandlerDeps["workspaceManager"];
  resolveProjectRoot?: WorkspaceToolHandlerDeps["resolveProjectRoot"];
  resolveProjectEngineType?: (projectId: string) => ProjectEngineType | null;
  onUpgradeApprovalRequired?: WorkspaceToolHandlerDeps["onUpgradeApprovalRequired"];
}

export interface McpToolHandlerContext {
  deps: SchedulingMcpGatewayDeps;
  callbacks: SchedulingMcpCallbacks;
  assertProjectAllowed: (session: ScopedMcpTokenRecord, projectId: string) => void;
  assertLiveWorkerTicket: (session: ScopedMcpTokenRecord) => string;
  consumePendingInputsGuard: (ticketId: string) => Record<string, unknown> | null;
  grantTokenProjectAccess: (token: string, projectId: string) => void;
}

export type McpToolHandler = (
  ctx: McpToolHandlerContext,
  session: ScopedMcpTokenRecord,
  rawArgs: Record<string, unknown>,
) => Promise<unknown> | unknown;
