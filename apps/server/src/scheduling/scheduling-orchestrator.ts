import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  COORDINATOR_ROLE_BOUNDARY_RULES,
  DEPENDENCY_SCHEDULING_PROMPT_RULES,
  DEFAULT_MODEL_POOL_CONFIG,
  MANDATE_FIDELITY_PROMPT_RULES,
  MATRIX_CORE_CAPABILITIES,
  MAX_HOOK_CHAIN_DEPTH,
  ManualHandoffRequestSchema,
  SchedulingInteractionKindSchema,
  TrustLevelSchema,
  auditCoordinatorBoundary,
  buildDefaultSprintContract,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  buildWorkerTaskReportPromptSection,
  classifyIntentLane,
  compileExplorePlanRevisionPrompt,
  composeWorkerDirectMessageWithQuotes,
  deriveEffectiveTextWithQuotes,
  detectStandingWorkflowRuleIntent,
  extractChatQuotesFromPayload,
  formatChatQuotesForPrompt,
  formatCoordinatorBoundaryRejection,
  formatSprintContractPromptSection,
  groupTasksForExpansion,
  hasSendableChatQuoteContent,
  inferBuiltinModelProfile,
  isExplorePlanConverted,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeDispatchDecisionReply,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOutputLanguage,
  normalizeProductDecisionCard,
  normalizeTaskTypeRoutingConfig,
  resolveLaneExecutionPolicy,
  resolveModelPoolDispatch,
  type BlindReviewResult,
  type ChatInteractionMode,
  type ChatQuote,
  type CreativeReportCardPayload,
  type DependencyBlockedUpstream,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ForceReleaseDependenciesRequest,
  type GlobalCoordCreateProjectArgs,
  type GlobalCoordReadHistoryArgs,
  type GlobalCoordStarterGenre,
  type GlobalRouteDecisionItem,
  type IntentClassificationResult,
  type IntentLane,
  type ManualHandoffRequest,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type ModelSwitchMode,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OutputLanguage,
  type PendingCoordinatorSwitch,
  type ProducerUtterance,
  type ProjectEngineType,
  type QuotaPoolCooldown,
  type ResolveDispatchDecisionInput,
  type SchedulingInteraction,
  type SchedulingTaskType,
  SchedulingTaskTypeSchema,
  type SprintContract,
  type StandingRuleProposal,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type TaskTypeRoutingRule,
  type TrustLevel,
  type UpdateTicketDependenciesRequest,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import {
  DispatchAttachmentService,
  formatDispatchAttachmentSummary,
} from "../services/dispatch-attachment-service.js";
import { recordExecutionEvent } from "../services/execution-trace-service.js";
import { ServiceError } from "../services/json-helpers.js";
import { resolveProjectWorkspaceRoot } from "../services/project-knowledge-service.js";
import {
  resolveLedgerFileCandidates,
  resolveUnboundProjectScratchDir,
} from "../services/gamestudio-paths.js";
import type { ProjectService } from "../services/project-service.js";
import { ReportAnnotationService } from "../services/report-annotation-service.js";
import { TaskReportService } from "../services/task-report-service.js";
import {
  materializeAndCompileProgressiveSkills,
  resolveWorkerRouting,
  selectSkillsForWorker,
} from "../services/routing-and-skills-service.js";
import type { EvolutionService } from "../services/evolution-service.js";
import { runDeterministicPostGateAsync } from "../services/durable-execution-service.js";
import type { SkillService } from "../services/skill-service.js";
import { SuperAgentHarnessService } from "../services/super-agent-harness-service.js";
import { resolveProviderFailoverProfile } from "./acp-provider-registry.js";
import { AcpProviderStreamError } from "./acp-client.js";
import { AcpRuntimeDriver } from "./acp-runtime-driver.js";
import {
  isParallelResearchTicket,
  isUnitySafeParallelTicket,
  requiresUnityEditorExclusiveSerial,
} from "./concurrency-policy.js";
import {
  buildBlindReviewPrompt,
  buildConsultPrompt,
  parseBlindReviewResponse,
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "./cross-cli-collaboration.js";
import {
  extractDecisionTicketId,
  isDependencyDecisionPayload,
  isMergeQueueDecisionPayload,
  reconcileStaleDecisionCards,
  supersedePendingDecisionCards,
} from "./decision-card-lifecycle.js";
import type { DependencyEvalAction } from "./dependency-manager.js";
import { EffectLaterError, EffectShutdownAbortError, EffectsQueue } from "./effects-queue.js";
import {
  RecoveryTracker,
  classifyFailure,
  createDefaultConnectivityProbe,
  evaluateRecoveryDecision,
  formatActionableProviderError,
  isFreeModelQuotaError,
  parseQuotaResetHint,
  type ConnectivityProbe,
} from "./failure-recovery.js";
import {
  COORDINATOR_INTERACTION_TICKET_ID,
  buildCoordinatorHandoffContext,
  buildCoordinatorHistoryContext,
  collectWorktreeGitSnapshot,
  attachTargetAssignmentToInteraction,
  buildHighFidelityHandoffContext,
  listTicketInteractions,
  recordSchedulingInteraction,
  type CoordinatorHandoffMessage,
} from "./handoff-context.js";
import {
  CapabilityDispatchResolver,
  buildEffectiveModelCatalog,
  resolveEffectiveDispatchSettings,
  type EffectiveModelCatalogResult,
} from "./capability-dispatch.js";
import {
  ImageGenCapabilityRegistry,
  buildImageGenExecutionContractPrompt,
  buildVideoGenExecutionContractPrompt,
  type ImageGenCapabilityProvider,
} from "./image-gen-providers.js";
import {
  collectConsultVisualAttachments,
  collectReviewVisualAttachments,
} from "./visual-review-attachments.js";
import {
  DEFAULT_MAX_HANDOFF_HOPS,
  ModelFailoverResolver,
  QuotaCooldownRegistry,
  resolveModelSwitchMode,
  type FailoverResolutionResult,
} from "./model-failover.js";
import {
  MergeQueueService,
  type IntegratorContext,
  type IntegratorModelInfo,
  type IntegratorResult,
  type MergeStageProgressEvent,
} from "./merge-queue-service.js";
import { resolveIntegratorTarget } from "./merge-escalation-router.js";
import { buildMergeConflictBrief } from "./merge-conflict-brief.js";
import {
  EXPLORER_SANDBOX_POLICY,
  INTEGRATOR_SANDBOX_POLICY,
  PEER_READONLY_SANDBOX_POLICY,
  STUDIO_GLOBAL_COORD_KEY,
  WORKER_SANDBOX_POLICY,
  resolveMcpServerName,
  type AgentRuntimeDriver,
  type DiscoveredProviderInfo,
  type DriverUpdateEvent,
  type PromptImageInput,
  type RuntimeStatus,
} from "./runtime-driver.js";
import {
  ensureGlobalThreadRow,
  insertGlobalDispatchMessage,
  matchMentionedProjectsInText,
  maybeSynthesizeGlobalOutcomeCard,
  mirrorProjectDecisionCardToGlobal,
  readLedgerExcerptReadOnly,
  reconcileGlobalDecisionCards,
  refreshGlobalCapsuleMessage,
  supersedePendingGlobalDecisionCards,
  syncGlobalThreadState,
} from "./global-dispatch-helpers.js";
import { SchedulingEngine } from "./scheduling-engine.js";
import {
  SchedulingMcpGateway,
  appendPluginMcpPromptHints,
} from "./scheduling-mcp-gateway.js";
import type {
  MergeQueueItem,
  SchedulingInput,
  SchedulingTicket,
  TicketStatus,
  WorkerLiveActivity,
  WorkspaceMode,
} from "./types.js";
import type {
  OrgDecisionActor,
  OrgLifecycleHooks,
  OrgMessageAuthor,
} from "../org/org-hooks.js";
import { WorkerActivityTracker } from "./worker-activity-tracker.js";
import { WorkerSlots } from "./worker-slots.js";
import { WorkerStreamStore } from "./worker-stream-store.js";
import { WorktreeManager } from "./worktree-manager.js";

export function shouldEnableStartupWarmup(opts: {
  explicit?: boolean;
  hasCustomDriver?: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  if (opts.explicit !== undefined) {
    return Boolean(opts.explicit);
  }
  if (opts.hasCustomDriver) {
    return false;
  }
  const env = opts.env ?? process.env;
  if (env.VITEST) {
    return false;
  }
  const platform = opts.platform ?? process.platform;
  if (platform === "win32") {
    return env.STUDIO_ENABLE_STARTUP_WARMUP === "1";
  }
  return true;
}

const COORDINATOR_FALLBACK_PRIORITY = [
  "opencode2",
  "antigravity",
  "codex",
  "claude-code",
] as const;

export function isCoordinatorStartupFailure(errorMessage: string): boolean {
  const msg = String(errorMessage ?? "");
  return (
    /ACP request '(?:initialize|session\/new|session\/load)' timed out/i.test(msg) ||
    /ACP subprocess exited .* while awaiting response/i.test(msg) ||
    /ACP stdin unavailable/i.test(msg) ||
    /is not registered/i.test(msg) ||
    /executable .* not found/i.test(msg) ||
    /\bENOENT\b/i.test(msg)
  );
}

export function pickFallbackCoordinatorProvider(
  providers: ReadonlyArray<{ id: string; available?: boolean }>,
  currentProviderId: string,
  triedProviderIds: ReadonlySet<string>,
): string | null {
  const candidates = providers.filter(
    (p) =>
      p.available === true &&
      p.id !== currentProviderId &&
      !triedProviderIds.has(p.id),
  );
  if (candidates.length === 0) return null;
  for (const preferredId of COORDINATOR_FALLBACK_PRIORITY) {
    if (candidates.some((c) => c.id === preferredId)) {
      return preferredId;
    }
  }
  return candidates[0]!.id;
}

export function formatActionableCoordinatorStartupError(opts: {
  primaryProviderId: string;
  attemptedProviders: ReadonlyArray<string>;
  rawError: string;
}): string {
  const triedList = Array.from(
    new Set([opts.primaryProviderId, ...opts.attemptedProviders].filter(Boolean)),
  ).join(" -> ");
  const cliHint =
    opts.primaryProviderId === "opencode2"
      ? "请在终端执行 `opencode acp` / `opencode auth` 检查冷启动耗时与登录状态"
      : `请在终端检查 ${opts.primaryProviderId} CLI 的安装路径、冷启动耗时与登录状态`;
  return `总控引擎启动失败（已尝试：${triedList}）：${opts.rawError}。建议：${cliHint}；如冷启动较慢，可配置环境变量 STUDIO_ACP_INITIALIZE_TIMEOUT_MS（如 45000）；也可在「设置 → 模型与执行引擎」中切换默认总控 CLI。`;
}

export interface SchedulingResilienceOptions {
  connectivityProbe?: ConnectivityProbe;
  networkBackoffBaseMs?: number;
  networkBackoffMaxMs?: number;
  maxNetworkWaitMs?: number;
  authReprobeDelaysMs?: readonly number[];
  autoHealBackoffBaseMs?: number;
  consultTimeoutMs?: number;
  enableStartupWarmup?: boolean;
}

export interface SchedulingOrchestratorDeps extends SchedulingResilienceOptions {
  config: ServerConfig;
  db: Database.Database;
  projectService: ProjectService;
  skillService?: SkillService;
  driver?: AgentRuntimeDriver;
  onBroadcastDispatchUpdated?: (projectId: string) => void;
  onBroadcastStudioDispatchUpdated?: (affectedProjectIds?: string[]) => void;
  onBroadcastWorkerStream?: (
    projectId: string,
    payload: {
      ticketId: string;
      assignmentId?: string | null;
      entry: WorkerStreamEntry;
      liveActivity?: WorkerLiveActivity | null;
    },
  ) => void;
}

interface StudioSettingsSnapshot {
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort: string;
  workerAgent: string;
  workerModel: string;
  workerEffort: string;
  outputLanguage: OutputLanguage;
  trustLevel: TrustLevel;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  taskRouting: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy: ModelFallbackPolicy;
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  modelCatalogOverrides: ModelCatalogOverrides;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelPool: ModelPoolConfig;
  maxConcurrentWorkers: number;
  maxAutoHealRounds: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
}

export interface DispatchMessageReceipt {
  messageId: string;
  routeTarget: "fast_command" | "explore" | "coordinator";
  lane: IntentLane;
  reason: string;
}

function countChangedFilesForTicketMerge(
  projectRoot: string,
  baseGitRef?: string | null,
  mergedCommitSha?: string | null,
): number {
  const files = new Set<string>();
  if (mergedCommitSha) {
    try {
      const out = execFileSync(
        "git",
        ["show", "--pretty=", "--name-only", mergedCommitSha],
        {
          cwd: projectRoot,
          encoding: "utf8",
          timeout: 3_000,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      for (const line of out.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) files.add(clean);
      }
    } catch {}
  }
  if (baseGitRef?.trim()) {
    try {
      const out = execFileSync(
        "git",
        ["diff", "--name-only", `${baseGitRef.trim()}..HEAD`],
        {
          cwd: projectRoot,
          encoding: "utf8",
          timeout: 3_000,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      for (const line of out.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) files.add(clean);
      }
    } catch {}
  }
  try {
    const raw = execFileSync("git", ["status", "--porcelain", "-z"], {
      cwd: projectRoot,
      encoding: "utf8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    for (const token of raw.split("\0")) {
      if (token.length > 3) {
        const rel = token.slice(3).trim();
        if (rel) files.add(rel);
      }
    }
  } catch {}
  return files.size;
}

export interface ActiveCoordinatorRunState {
  providerId: string;
  modelId: string | null;
  resolvedModelId: string | null;
  startedAt: number;
}

interface CoordinatorHandoffBriefRecord {
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string | null;
  mode: ModelSwitchMode;
  reason: string;
}

export interface SettingsUpdateSummary {
  coordinatorTargetChanged?: boolean;
  outputLanguageChanged?: boolean;
}

function mapTicketStatusToJobStatus(
  status: TicketStatus,
): "queued" | "starting" | "running" | "needs_input" | "done" | "failed" | "stopped" {
  switch (status) {
    case "waiting_deps":
    case "queued":
      return "queued";
    case "running":
    case "ready_to_merge":
    case "merging":
      return "running";
    case "waiting_human":
    case "merge_blocked":
      return "needs_input";
    case "merged":
      return "done";
    case "blocked":
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
  }
}

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 10)}`;
}

/** Pure read-only constraints excerpt — never writes files or dirties git trees. */
function readConstraintsReadOnly(projectRoot: string | null): string {
  if (!projectRoot || !fs.existsSync(projectRoot)) return "";
  const candidates = resolveLedgerFileCandidates(projectRoot, "CONSTRAINTS.md");
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      try {
        return fs.readFileSync(candidate, "utf8").slice(0, 4000);
      } catch {
        return "";
      }
    }
  }
  return "";
}

function describeCoordinatorLiveUpdate(
  event: DriverUpdateEvent,
  scope: "global" | "project",
): string | null {
  const rawUpdate =
    event.raw && typeof event.raw === "object" && "update" in event.raw
      ? ((event.raw as { update?: Record<string, unknown> }).update ?? {})
      : {};
  const updateType = String(rawUpdate.sessionUpdate ?? event.type ?? "");
  if (updateType === "agent_thought_chunk") {
    return scope === "global"
      ? "通用总控正在分析意图与目标项目…"
      : "总控正在理解需求并评估路由…";
  }
  if (updateType === "tool_call" || updateType === "tool_call_update") {
    const hint = `${String(rawUpdate.title ?? "")} ${JSON.stringify(rawUpdate.rawInput ?? "")}`.toLowerCase();
    if (hint.includes("create_project")) {
      return "通用总控正在创建或准备游戏项目…";
    }
    if (hint.includes("update_project_status")) {
      return "通用总控正在更新项目生命周期状态…";
    }
    if (hint.includes("get_studio_health") || hint.includes("list_capabilities")) {
      return "通用总控正在查询工作室态势与可用能力…";
    }
    if (hint.includes("get_ticket_report")) {
      return "通用总控正在读取目标工单任务报告…";
    }
    if (hint.includes("retry_ticket")) {
      return "通用总控正在重新排队重试工单…";
    }
    if (hint.includes("request_status")) {
      return "总控正在向执行中 Worker 请求进展汇报…";
    }
    if (hint.includes("get_project_digest")) {
      return "通用总控正在查阅目标项目账本…";
    }
    if (hint.includes("list_projects") || hint.includes("list_tickets")) {
      return scope === "global"
        ? "通用总控正在核对跨项目工单状态…"
        : "总控正在核对当前项目工单状态…";
    }
    if (hint.includes("global_coord_route") || hint.includes("coord_route")) {
      return scope === "global"
        ? "通用总控正在派发跨项目工单…"
        : "总控正在派发工单并整理回复…";
    }
    if (hint.includes("ask_user")) {
      return "总控正在生成确认问题…";
    }
    if (hint.includes("coord_reply") || hint.includes("global_coord_reply")) {
      return "总控正在整理回复内容…";
    }
    if (hint.includes("search")) {
      return "总控正在连接调度工具…";
    }
    return scope === "global"
      ? "通用总控正在执行跨项目调度…"
      : "总控正在执行调度操作…";
  }
  if (updateType === "agent_message_chunk") {
    return "总控正在整理回复…";
  }
  return null;
}

function isCoordinatorToolErrorUpdate(event: DriverUpdateEvent): boolean {
  const rawUpdate =
    event.raw && typeof event.raw === "object" && "update" in event.raw
      ? ((event.raw as { update?: Record<string, unknown> }).update ?? {})
      : {};
  const sessionUpdate = String(rawUpdate.sessionUpdate ?? event.type ?? "");
  if (sessionUpdate !== "tool_call_update") return false;
  const text = `${String(rawUpdate.title ?? "")} ${JSON.stringify(rawUpdate.content ?? "")} ${JSON.stringify(rawUpdate.error ?? "")} ${JSON.stringify(rawUpdate.rawOutput ?? "")}`;
  return /unknown tool/i.test(text);
}

function parseJsonObjectSafe(raw?: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseJsonStringArraySafe(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function extractGlobalDecisionReplyFromRow(r: {
  payload_json?: string;
  decision_choice?: string | null;
  content_md?: string;
}): {
  replyText: string;
  questionContext?: string;
  ticketId?: string;
  payload: Record<string, unknown>;
} {
  const payload = parseJsonObjectSafe(r.payload_json);
  const ticketId =
    typeof payload.ticketId === "string" && payload.ticketId.trim()
      ? payload.ticketId.trim()
      : undefined;
  const resObj =
    payload.resolution && typeof payload.resolution === "object"
      ? (payload.resolution as Record<string, unknown>)
      : null;
  const choice =
    typeof resObj?.choice === "string" ? resObj.choice.trim() : "";
  const freeText =
    typeof resObj?.freeText === "string" ? resObj.freeText.trim() : "";
  const combined =
    choice && freeText
      ? choice === freeText
        ? choice
        : `${choice}（${freeText}）`
      : choice || freeText;
  const replyText = r.decision_choice?.trim() || combined || "";
  const questionContext =
    (typeof payload.question === "string" && payload.question.trim()) ||
    r.content_md?.trim() ||
    undefined;
  return {
    replyText,
    ...(questionContext ? { questionContext } : {}),
    ...(ticketId ? { ticketId } : {}),
    payload,
  };
}

/**
 * Self-hosted ACP composition root connecting SchedulingEngine, durable SQLite EffectsQueue,
 * WorkerSlots, project-local WorktreeManager, serial MergeQueueService, and role-isolated MCP Gateway.
 */
export interface WorkerLiveLogEntry {
  role: "system" | "assistant";
  subject: string;
  body: string;
  createdAt: number;
}

export class SchedulingOrchestrator {
  readonly effects: EffectsQueue;
  readonly slots: WorkerSlots;
  readonly engine: SchedulingEngine;
  readonly worktrees: WorktreeManager;
  readonly mergeQueue: MergeQueueService;
  readonly mcpGateway: SchedulingMcpGateway;
  readonly driver: AgentRuntimeDriver;
  readonly attachments: DispatchAttachmentService;
  readonly taskReports: TaskReportService;
  readonly reportAnnotations: ReportAnnotationService;
  readonly workerStreams: WorkerStreamStore;
  readonly harness: SuperAgentHarnessService;

  private readonly activeCoordTurns = new Set<string>();
  private readonly activeExploreTurns = new Set<string>();
  private readonly exploreTurnActedProjects = new Set<string>();
  private readonly activeExplorePlanIdsByProject = new Map<string, string>();
  private readonly expandingPlanIds = new Set<string>();
  private readonly activeExploreRevisionContext = new Map<
    string,
    {
      planId: string;
      submittedAnnotationIds: string[];
      producerNote: string;
      updatedPlanId?: string;
      touchedPlan: boolean;
    }
  >();
  private readonly hooksEvaluatedTicketIds = new Set<string>();
  private readonly triggerIntentCache = new Map<
    string,
    {
      lane: IntentLane;
      classification: IntentClassificationResult;
      text: string;
      standingRuleProposal: StandingRuleProposal | null;
    }
  >();
  private readonly coordTurnActedProjects = new Set<string>();
  private readonly activeCoordinatorRuns = new Map<
    string,
    ActiveCoordinatorRunState
  >();
  private readonly pendingCoordinatorSwitches = new Map<
    string,
    PendingCoordinatorSwitch
  >();
  private readonly pendingCoordinatorHandoffContext = new Map<
    string,
    CoordinatorHandoffBriefRecord
  >();
  private readonly lastCoordinatorRuntime = new Map<
    string,
    { providerId: string; modelId: string | null }
  >();
  private readonly turnCreatedDecisionIds = new Map<string, Set<string>>();
  private isGlobalCoordTurnRunning = false;
  private globalCoordTurnActed = false;
  private globalCoordLiveDigest: string | null = null;
  private globalWarmInjectedProjectIds = new Set<string>();
  private globalTurnCreatedDecisionIds = new Set<string>();
  private activeGlobalCapsuleId: string | null = null;
  private readonly projectCoordLiveDigest = new Map<string, string>();
  private readonly serialSharedLeases = new Map<string, string>();
  private readonly concurrentReadOnlyTickets = new Set<string>();
  private readonly activeDeliverInputTickets = new Set<string>();
  private readonly interruptedForSteerTickets = new Set<string>();
  private readonly waitingHumanTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly waitingHumanHibernateMs = 180_000;
  private readonly activeSessionTokens = new Map<string, string>();
  private readonly ticketCapsuleMap = new Map<string, string>();
  private readonly activeCapsuleByProject = new Map<string, string>();
  private readonly workerLiveLogs = new Map<string, WorkerLiveLogEntry[]>();
  private readonly activityTracker = new WorkerActivityTracker();
  private readonly recoveryTracker = new RecoveryTracker();
  private readonly quotaCooldowns: QuotaCooldownRegistry;
  private readonly failoverResolver: ModelFailoverResolver;
  private readonly capabilityDispatchResolver: CapabilityDispatchResolver;
  readonly imageGenRegistry = new ImageGenCapabilityRegistry();
  private lastKnownProviders: DiscoveredProviderInfo[] | null = null;
  private usageSummaryProvider: (() => Promise<SubscriptionUsageSummary | null>) | null =
    null;
  private projectCreator:
    | ((
        input: {
          name?: string;
          idea: string;
          engineType?: ProjectEngineType;
          genre?: GlobalCoordStarterGenre;
          artStyle?: string;
          localPath?: string;
          autoStart?: boolean;
        },
        userId: string,
      ) => Promise<{
        projectId: string;
        userMessage: unknown | null;
      }>)
    | null = null;
  private readonly connectivityProbe: ConnectivityProbe;
  private readonly pendingIntegrators = new Map<
    string,
    (res: IntegratorResult) => void
  >();
  private orgHooks: OrgLifecycleHooks | null = null;
  private started = false;
  private closed = false;
  private drainingForRestart = false;

  setOrgLifecycleHooks(hooks: OrgLifecycleHooks | null): void {
    this.orgHooks = hooks;
  }

  enqueueOrgEffect(
    kind:
      | "bot_turn"
      | "item_checkback"
      | "memory_freshness_sweep"
      | "memory_compaction"
      | "org_automation_tick"
      | "org_external_dispatch",
    effectKey: string,
    payload: Record<string, unknown>,
    options?: { delayMs?: number },
  ): void {
    this.effects.enqueue(kind, effectKey, payload, options);
  }

  constructor(private readonly deps: SchedulingOrchestratorDeps) {
    this.connectivityProbe =
      deps.connectivityProbe ?? createDefaultConnectivityProbe();
    this.quotaCooldowns = new QuotaCooldownRegistry(deps.db);
    this.failoverResolver = new ModelFailoverResolver(this.quotaCooldowns);
    this.capabilityDispatchResolver = new CapabilityDispatchResolver(this.quotaCooldowns);
    this.attachments = new DispatchAttachmentService(deps.db, deps.config);
    this.taskReports = new TaskReportService(deps.db);
    this.reportAnnotations = new ReportAnnotationService(deps.db);
    this.harness = new SuperAgentHarnessService(deps.db, {
      dataDir: deps.config.dataDir,
      projectService: deps.projectService,
    });
    this.workerStreams = new WorkerStreamStore(deps.db, {
      onEntryUpdated: (projectId, entry, liveActivity) => {
        deps.onBroadcastWorkerStream?.(projectId, {
          ticketId: entry.ticketId,
          assignmentId: entry.assignmentId,
          entry,
          liveActivity,
        });
      },
    });
    const initialSettings = this.readSettingsSnapshot();

    this.effects = new EffectsQueue(deps.db, {
      sweepIntervalMs: 2000,
      baseBackoffMs: 1000,
      maxBackoffMs: 60_000,
    });
    this.slots = new WorkerSlots(initialSettings.maxConcurrentWorkers, () => {
      this.effects.rescheduleMatchingDueNow(
        "launch_assignment",
        (_payload, meta) => meta.lastError === "WorkerSlots capacity reached",
      );
      this.effects.kick();
    });
    this.engine = new SchedulingEngine(deps.db, this.effects, this.slots, {
      defaultProviderId: initialSettings.workerAgent,
      defaultModelId: initialSettings.workerModel || null,
      resolveRoutingSettings: () => this.readSettingsSnapshot(),
      resolveDispatchContext: () => {
        const rawCached =
          this.driver.getCachedProviders?.() ?? this.lastKnownProviders ?? [];
        const cached = this.augmentProvidersWithCapabilities(rawCached);
        const profilesByProvider = new Map<
          string,
          ReturnType<typeof resolveProviderFailoverProfile>
        >();
        for (const p of cached) {
          profilesByProvider.set(
            p.id,
            resolveProviderFailoverProfile(
              this.driver.getProviderDescriptor?.(p.id) ?? null,
              p.id,
            ),
          );
        }
        return {
          providers: cached,
          profilesByProvider,
          cooldowns: this.quotaCooldowns,
        };
      },
      shouldRunSerialPostReviewOrApproval: (ticket) => {
        if ((ticket.hookDepth ?? 0) >= MAX_HOOK_CHAIN_DEPTH) {
          return false;
        }
        const settings = this.readSettingsSnapshot();
        const policy = resolveLaneExecutionPolicy({
          lane: ticket.intentLane ?? "L1_fast",
          trustLevel: settings.trustLevel,
          taskType: ticket.taskType ?? "coding",
          modelFallbackPolicy: settings.modelFallbackPolicy,
          mergeAutoL0: settings.mergeAutoL0,
        });
        return policy.shouldRunBlindReview || policy.requireMergeApproval;
      },
      onTicketChanged: (ticketId) => {
        const changed = this.engine.getTicket(ticketId);
        if (
          changed &&
          (changed.status === "merged" ||
            changed.status === "stopped" ||
            changed.status === "failed")
        ) {
          this.activityTracker.clear(ticketId);
        }
        this.syncTicketProjection(ticketId);
        this.orgHooks?.onTicketChanged?.(ticketId);
      },
      onDependencyActions: (actions) => {
        this.handleDependencyEvaluationActions(actions);
      },
    });
    this.worktrees = new WorktreeManager();
    this.mergeQueue = new MergeQueueService(
      deps.db,
      this.engine,
      this.worktrees,
    );

    this.mcpGateway = new SchedulingMcpGateway({
      engine: this.engine,
      mergeQueue: this.mergeQueue,
      streamStore: this.workerStreams,
      dataDir: deps.config.dataDir,
      getOutputLanguage: () => this.readSettingsSnapshot().outputLanguage,
      callbacks: {
        onCoordRoute: ({ projectId, decisions }) => {
          this.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(this.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: this.turnCreatedDecisionIds.get(projectId),
            reason: "已由后续对话处理",
          });
          const acceptedTickets: SchedulingTicket[] = [];
          const allTickets = this.engine.listTickets(projectId);
          for (const d of decisions) {
            if (d.kind === "accept") {
              const found = allTickets.find(
                (t) => t.originMessageId === d.triggerId && t.title === d.title,
              );
              if (found) {
                const cached = found.originMessageId
                  ? this.triggerIntentCache.get(found.originMessageId)
                  : undefined;
                const lane =
                  found.intentLane ??
                  cached?.lane ??
                  classifyIntentLane({
                    text: found.producerVerbatim || found.mandate,
                    trustLevel: this.readSettingsSnapshot().trustLevel,
                  }).lane;
                const contract =
                  found.sprintContract ??
                  buildDefaultSprintContract({
                    contractId: `sc-${found.id}`,
                    lane,
                    verificationDomain: cached?.classification.verificationDomain,
                    title: found.title,
                    text: found.producerVerbatim || found.mandate,
                    nonGoals: cached?.classification.suggestedNonGoals,
                    defaultAssumptions: cached?.classification.suggestedAssumptions,
                  });
                this.engine.attachTicketHarnessMetadata(found.id, {
                  intentLane: lane,
                  sprintContract: contract,
                });
                found.intentLane = lane;
                found.sprintContract = contract;
                const defaultOwner =
                  found.ownerMemberId ??
                  this.orgHooks?.resolveDefaultOwnerMemberId?.(projectId) ??
                  null;
                if (!found.ownerMemberId && defaultOwner) {
                  this.engine.attachTicketOrgMetadata(found.id, {
                    ownerMemberId: defaultOwner,
                  });
                  found.ownerMemberId = defaultOwner;
                }
                this.orgHooks?.onTicketAccepted?.(found, {
                  onBehalfOfMemberId: defaultOwner,
                });
                acceptedTickets.push(found);
              }
            } else if (d.kind === "attach" || d.kind === "stop" || d.kind === "update_deps") {
              this.projectTicketState(d.ticketId);
            }
          }

          if (acceptedTickets.length > 0) {
            const capsuleId =
              this.activeCapsuleByProject.get(projectId) ??
              this.ensureProgressCapsule(projectId, acceptedTickets);
            for (const t of acceptedTickets) {
              this.ticketCapsuleMap.set(t.id, capsuleId);
              this.engine.setTicketCapsuleId(t.id, capsuleId);
              recordExecutionEvent(this.deps.db, {
                projectId,
                capsuleMessageId: capsuleId,
                jobId: t.id,
                kind: "worker_queued",
                fromNodeId: "coordinator",
                toNodeId: `worker:${t.id}`,
                actorRole: t.roleLabel,
                agentId: t.providerId,
                modelId: t.modelId,
                effectiveModelLabel: t.modelId || "默认模型",
                modelTier: t.modelTier ?? "t2",
                title: `派发工单：${t.title}`,
                detailMd: (t.producerVerbatim || t.mandate).slice(0, 320),
                status: "queued",
              });
            }
            this.refreshCapsuleMessage(capsuleId, projectId);
          }

          for (const t of allTickets) {
            this.syncTicketProjection(t.id);
          }
          this.syncProjectThreadState(projectId);
          this.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onCoordAskUser: ({ projectId, question, options }) => {
          this.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(this.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: this.turnCreatedDecisionIds.get(projectId),
            reason: "已被更新的总控确认替代",
          });
          const normalized = normalizeProductDecisionCard({ question, options });
          const messageId = this.insertDispatchMessage(projectId, {
            role: "dispatcher",
            kind: "decision_card",
            contentMd: normalized.question,
            status: "pending_decision",
            payload: {
              title: "总控需要你的确认",
              question: normalized.question,
              ...(normalized.truncatedCount > 0
                ? { truncatedCount: normalized.truncatedCount }
                : {}),
              options: normalized.options.map((label, idx) => ({
                id: `opt_${idx + 1}`,
                label,
              })),
            },
          });
          this.turnCreatedDecisionIds.get(projectId)?.add(messageId);
          this.syncProjectThreadState(projectId);
          this.deps.onBroadcastDispatchUpdated?.(projectId);
          return { messageId };
        },
        onExplorerUpdatePlan: ({
          projectId,
          planId,
          changeSummary,
          resolvedAnnotationIds,
          ...rest
        }) => {
          const revCtx = this.activeExploreRevisionContext.get(projectId);
          const candidateId = this.resolveEditableExplorePlanId(
            projectId,
            revCtx?.planId ?? planId,
          );
          const existing = candidateId ? this.harness.getPlan(candidateId) : null;
          const isTargetRevision = Boolean(
            revCtx && candidateId && candidateId === revCtx.planId,
          );
          const isFillingInitialPlaceholder = Boolean(
            existing &&
              existing.status === "exploring" &&
              !existing.proposalMd.trim() &&
              existing.tasks.length === 0 &&
              existing.openQuestions.length === 0 &&
              existing.revision === 1 &&
              !isTargetRevision,
          );

          const explicitlyResolved = Array.from(
            new Set(resolvedAnnotationIds ?? []),
          );
          if (candidateId && explicitlyResolved.length > 0) {
            this.reportAnnotations.markAnnotationsResolvedByIds(
              projectId,
              "explore_plan",
              candidateId,
              explicitlyResolved,
            );
          }

          const plan = this.harness.createOrUpdatePlan({
            ...(candidateId ? { id: candidateId } : {}),
            projectId,
            ...rest,
            revising: true,
            ...(existing
              ? isFillingInitialPlaceholder
                ? {
                    bumpRevision: false,
                    changeSummary: undefined,
                  }
                : {
                    bumpRevision:
                      isTargetRevision ||
                      Boolean(changeSummary?.trim()) ||
                      Boolean(rest.proposalMd?.trim() && rest.proposalMd !== existing.proposalMd),
                    changeSummary:
                      changeSummary?.trim() ||
                      (isTargetRevision
                        ? `结合 ${revCtx!.submittedAnnotationIds.length} 条批注更新方案`
                        : undefined),
                    addressedAnnotationIds: explicitlyResolved,
                    ...(isTargetRevision && revCtx?.producerNote
                      ? { producerNote: revCtx.producerNote }
                      : {}),
                  }
              : {
                  changeSummary: changeSummary?.trim() || "生成首版创意报告",
                }),
          });
          this.activeExplorePlanIdsByProject.set(projectId, plan.id);
          if (revCtx) {
            revCtx.touchedPlan = true;
            revCtx.updatedPlanId = plan.id;
          }
          this.exploreTurnActedProjects.add(projectId);
          this.upsertCreativeReportAnchorMessage(projectId, plan, { revising: true });
          this.deps.onBroadcastDispatchUpdated?.(projectId);
          return { plan };
        },
        onExplorerAskUser: ({ projectId, planId, question, options }) => {
          this.exploreTurnActedProjects.add(projectId);
          const normalized = normalizeProductDecisionCard({ question, options });
          const editableId = this.resolveEditableExplorePlanId(projectId, planId);
          let plan = editableId ? this.harness.getPlan(editableId) : null;
          if (!plan) {
            plan = this.harness.createOrUpdatePlan({
              projectId,
              status: "exploring",
              title: "创意方案报告",
              summary: normalized.question.slice(0, 180),
              revising: true,
            });
          }
          const recOption =
            normalized.options.find((o) => /推荐|★/.test(o)) ??
            normalized.options[0];
          const nextQuestion: ExploreOpenQuestion = {
            id: `q-${crypto.randomUUID().slice(0, 6)}`,
            question: normalized.question.slice(0, 1000),
            options: normalized.options.slice(0, 6),
            ...(recOption ? { recommendedOption: recOption.slice(0, 240) } : {}),
            selectedOption: null,
            resolved: false,
          };
          const normKey = (s: string) => s.replace(/\s+/g, "").toLowerCase();
          const existingIdx = plan.openQuestions.findIndex(
            (q) => normKey(q.question) === normKey(nextQuestion.question),
          );
          const mergedQuestions =
            existingIdx >= 0
              ? plan.openQuestions.map((q, idx) =>
                  idx === existingIdx
                    ? { ...q, options: nextQuestion.options, recommendedOption: nextQuestion.recommendedOption }
                    : q,
                )
              : [...plan.openQuestions, nextQuestion].slice(-6);
          const updatedPlan = this.harness.createOrUpdatePlan({
            id: plan.id,
            projectId,
            title: plan.title,
            openQuestions: mergedQuestions,
            revising: true,
          });
          this.activeExplorePlanIdsByProject.set(projectId, updatedPlan.id);
          const anchorId = this.upsertCreativeReportAnchorMessage(
            projectId,
            updatedPlan,
            { revising: true },
          );
          this.syncProjectThreadState(projectId);
          this.deps.onBroadcastDispatchUpdated?.(projectId);
          return { messageId: anchorId, planId: updatedPlan.id };
        },
        onExplorerReply: ({ projectId, text }) => {
          this.exploreTurnActedProjects.add(projectId);
          const cleanNote = text.trim();
          if (!cleanNote) return;
          const editableId = this.resolveEditableExplorePlanId(projectId, null);
          let plan = editableId ? this.harness.getPlan(editableId) : null;
          if (!plan) {
            plan = this.harness.createOrUpdatePlan({
              projectId,
              status: "exploring",
              title: "创意方案报告",
              summary: cleanNote.slice(0, 200),
              proposalMd: cleanNote,
              latestExplorerNote: cleanNote.slice(0, 2000),
              revising: true,
            });
          } else {
            plan = this.harness.createOrUpdatePlan({
              id: plan.id,
              projectId,
              title: plan.title,
              latestExplorerNote: cleanNote.slice(0, 2000),
              ...(plan.proposalMd.trim().length === 0 ? { proposalMd: cleanNote } : {}),
              revising: true,
            });
          }
          this.activeExplorePlanIdsByProject.set(projectId, plan.id);
          this.upsertCreativeReportAnchorMessage(projectId, plan, { revising: true });
          this.syncProjectThreadState(projectId);
          this.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onCoordReply: ({ projectId, text }) => {
          this.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(this.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: this.turnCreatedDecisionIds.get(projectId),
            reason: "已由后续对话处理",
          });
          this.insertDispatchMessage(projectId, {
            role: "dispatcher",
            kind: "text",
            contentMd: text,
            status: "sent",
            payload: {},
          });
          this.syncProjectThreadState(projectId);
          this.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onGlobalCoordListProjects: ({ allowedProjectIds }) => {
          const allProjects = this.deps.projectService.listProjects().filter((p) =>
            !allowedProjectIds || allowedProjectIds.has(p.id),
          );
          return allProjects.map((p) => {
            this.ensureThreadRow(p.id);
            const thread = this.deps.db
              .prepare(
                "SELECT status, active_goal, latest_digest FROM project_dispatch_threads WHERE project_id = ?",
              )
              .get(p.id) as
              | { status: string; active_goal: string; latest_digest: string }
              | undefined;
            const counts = this.deps.db
              .prepare(
                `SELECT
                  (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status IN ('queued','starting','running','needs_input')) AS active_workers,
                  (SELECT COUNT(*) FROM dispatch_messages WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision') AS pending_decisions`,
              )
              .get(p.id, p.id) as { active_workers: number; pending_decisions: number };
            return {
              projectId: p.id,
              name: p.name,
              slug: p.slug,
              engineType: p.engineType,
              status: thread?.status ?? "idle",
              activeWorkersCount: counts.active_workers,
              pendingDecisionCount: counts.pending_decisions,
              activeGoal: thread?.active_goal ?? "",
              latestDigest: thread?.latest_digest ?? "",
            };
          });
        },
        onGlobalCoordGetProjectDigest: ({ projectId }) => {
          const project = this.deps.projectService.requireProjectById(projectId);
          if (this.isGlobalCoordTurnRunning && !this.globalCoordTurnActed) {
            this.globalCoordLiveDigest = `通用总控正在查阅「${project.name}」账本…`;
            this.syncGlobalThreadState();
            this.deps.onBroadcastStudioDispatchUpdated?.([project.id]);
          }
          const root = this.resolveProjectRoot(projectId);
          return {
            projectId: project.id,
            name: project.name,
            engineType: project.engineType,
            constraintsExcerpt: readLedgerExcerptReadOnly(root, "CONSTRAINTS.md"),
            stateDigestExcerpt: readLedgerExcerptReadOnly(root, "STATE_DIGEST.md"),
          };
        },
        onGlobalCoordProjectExists: (projectId) => {
          return Boolean(this.deps.projectService.getProjectById(projectId));
        },
        onGlobalCoordReadProducerContext: (triggerId) => {
          return this.readGlobalProducerUtterancesForTrigger(triggerId).map(
            (u) => u.text,
          );
        },
        onGlobalCoordReadRecentProducerContext: (triggerId, allowedProjectIds) => {
          return this.readGlobalRecentProducerContext(
            triggerId,
            allowedProjectIds ?? null,
          );
        },
        onGlobalCoordReadProducerUtterances: (triggerId) => {
          return this.readGlobalProducerUtterancesForTrigger(triggerId);
        },
        onGlobalCoordReadHistory: (input) => {
          return this.readGlobalDispatchHistory(input);
        },
        onGlobalCoordRoute: ({ decisions, results, replyText }) => {
          this.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(this.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: this.globalTurnCreatedDecisionIds,
            reason: "已由后续通用调度处理",
          });

          const projectNameById = this.buildProjectNameMap();
          const acceptedByProject = new Map<string, SchedulingTicket[]>();
          const affectedProjectIds = new Set<string>();

          for (let idx = 0; idx < decisions.length; idx++) {
            const d = decisions[idx]!;
            const res = results[idx];
            if (!res?.accepted) continue;
            if (d.kind === "accept" && res.ticketId) {
              const t = this.engine.getTicket(res.ticketId);
              if (t) {
                affectedProjectIds.add(t.projectId);
                const list = acceptedByProject.get(t.projectId) ?? [];
                list.push(t);
                acceptedByProject.set(t.projectId, list);
              }
            } else if ((d.kind === "attach" || d.kind === "stop" || d.kind === "update_deps") && res.ticketId) {
              if (d.projectId) affectedProjectIds.add(d.projectId);
              this.projectTicketState(res.ticketId);
            }
          }

          const allAcceptedTickets = Array.from(acceptedByProject.values()).flat();
          if (allAcceptedTickets.length > 0) {
            const globalCapsuleId =
              this.activeGlobalCapsuleId ??
              insertGlobalDispatchMessage(this.deps.db, {
                role: "dispatcher",
                kind: "progress_capsule",
                contentMd: `跨项目已派发 ${allAcceptedTickets.length} 项工单`,
                status: "sent",
                targetProjectIds: Array.from(acceptedByProject.keys()),
                payload: {
                  originScope: "studio_global",
                  jobs: [],
                },
              });
            this.activeGlobalCapsuleId = globalCapsuleId;

            for (const [projId, projTickets] of acceptedByProject.entries()) {
              this.ensureThreadRow(projId);
              const projCapsuleId = this.ensureProgressCapsule(projId, projTickets, {
                originScope: "studio_global",
                globalCapsuleMessageId: globalCapsuleId,
              });
              for (const t of projTickets) {
                this.ticketCapsuleMap.set(t.id, projCapsuleId);
                this.engine.setTicketCapsuleId(t.id, projCapsuleId);
                this.engine.setTicketGlobalCapsuleId(t.id, globalCapsuleId);
                recordExecutionEvent(this.deps.db, {
                  projectId: projId,
                  capsuleMessageId: projCapsuleId,
                  jobId: t.id,
                  kind: "worker_queued",
                  fromNodeId: "coordinator",
                  toNodeId: `worker:${t.id}`,
                  actorRole: t.roleLabel,
                  agentId: t.providerId,
                  modelId: t.modelId,
                  effectiveModelLabel: t.modelId || "默认模型",
                  modelTier: t.modelTier ?? "t2",
                  title: `通用调度派单：${t.title}`,
                  detailMd: (t.producerVerbatim || t.mandate).slice(0, 320),
                  status: "queued",
                });
                this.syncTicketProjection(t.id);
              }
              this.refreshCapsuleMessage(projCapsuleId, projId);
            }

            refreshGlobalCapsuleMessage(
              this.deps.db,
              this.engine,
              this.activityTracker,
              this.recoveryTracker,
              projectNameById,
              globalCapsuleId,
            );
          }

          if (replyText?.trim()) {
            insertGlobalDispatchMessage(this.deps.db, {
              role: "dispatcher",
              kind: "text",
              contentMd: replyText.trim(),
              status: "sent",
              targetProjectIds: Array.from(affectedProjectIds),
              payload: {},
            });
          }

          for (const pid of affectedProjectIds) {
            this.syncProjectThreadState(pid);
            this.deps.onBroadcastDispatchUpdated?.(pid);
          }
          if (allAcceptedTickets.length > 0) {
            this.effects.kick();
          }
          this.syncGlobalThreadState();
          this.deps.onBroadcastStudioDispatchUpdated?.(Array.from(affectedProjectIds));
        },
        onGlobalCoordAskUser: ({ question, options, kind, allowedProjectIds }) => {
          this.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(this.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: this.globalTurnCreatedDecisionIds,
            reason: "已被更新的通用调度确认替代",
          });
          let resolvedOptions = options;
          if (kind === "project_disambiguation" && resolvedOptions.length === 0) {
            const accessible = this.deps.projectService
              .listProjects()
              .filter((p) => !allowedProjectIds || allowedProjectIds.has(p.id))
              .slice(0, 8)
              .map((p) => p.name);
            resolvedOptions = [...accessible, "新建一个独立项目来承接"];
          } else if (resolvedOptions.length === 0) {
            resolvedOptions = ["确认并派单执行", "我再补充具体要求"];
          }
          const messageId = insertGlobalDispatchMessage(this.deps.db, {
            role: "dispatcher",
            kind: "decision_card",
            contentMd: question,
            status: "pending_decision",
            payload: {
              decisionKind: kind ?? "clarification",
              title:
                kind === "project_disambiguation"
                  ? "请确认目标项目"
                  : "通用调度需要你的确认",
              question,
              options: resolvedOptions.map((label, idx) => ({
                id: `opt_${idx + 1}`,
                label,
              })),
            },
          });
          this.globalTurnCreatedDecisionIds.add(messageId);
          this.syncGlobalThreadState();
          this.deps.onBroadcastStudioDispatchUpdated?.([]);
          return { messageId };
        },
        onGlobalCoordReply: ({ text }) => {
          this.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(this.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: this.globalTurnCreatedDecisionIds,
            reason: "已由后续通用调度处理",
          });
          insertGlobalDispatchMessage(this.deps.db, {
            role: "dispatcher",
            kind: "text",
            contentMd: text,
            status: "sent",
            payload: {},
          });
          this.syncGlobalThreadState();
          this.deps.onBroadcastStudioDispatchUpdated?.([]);
        },
        onGlobalCoordCreateProject: async (input) => {
          const needsConfirm =
            Boolean(input.localPath?.trim()) || input.requireConfirmation === true;
          if (needsConfirm) {
            const summaryLines = [
              `拟创建项目「${input.name}」（引擎：${input.engineType ?? "web"}${input.genre ? `，品类：${input.genre}` : ""}）`,
              input.localPath?.trim()
                ? `绑定本地目录：${input.localPath.trim()}`
                : "创建位置：工作室受管游戏目录",
              `立项描述：${input.idea}`,
            ];
            const question = summaryLines.join("\n");
            const askAudit = auditCoordinatorBoundary({
              channel: "global_coord_ask_user",
              text: question,
              producerTexts: input.triggerId
                ? this.deps.db
                    .prepare(
                      "SELECT content_md FROM studio_dispatch_messages WHERE id = ? AND role = 'user' LIMIT 1",
                    )
                    .all(input.triggerId)
                    .map((r) => String((r as { content_md?: string }).content_md ?? ""))
                : undefined,
            });
            if (!askAudit.allowed) {
              throw new Error(formatCoordinatorBoundaryRejection(askAudit));
            }
            supersedePendingGlobalDecisionCards(this.deps.db, {
              onlyStandaloneCoordinatorCards: true,
              excludeMessageIds: this.globalTurnCreatedDecisionIds,
              reason: "已被更新的项目创建确认替代",
            });
            const messageId = insertGlobalDispatchMessage(this.deps.db, {
              role: "dispatcher",
              kind: "decision_card",
              contentMd: question,
              status: "pending_decision",
              payload: {
                decisionKind: "create_project_confirm",
                title: `确认创建项目：${input.name}`,
                question,
                projectDraft: {
                  name: input.name,
                  idea: input.idea,
                  engineType: input.engineType ?? "web",
                  ...(input.genre ? { genre: input.genre } : {}),
                  ...(input.artStyle ? { artStyle: input.artStyle } : {}),
                  ...(input.localPath?.trim()
                    ? { localPath: input.localPath.trim() }
                    : {}),
                  autoStart: input.autoStart === true,
                },
                options: [
                  { id: "confirm_create", label: "确认创建项目" },
                  { id: "cancel_create", label: "取消，我再调整参数" },
                ],
              },
            });
            this.globalTurnCreatedDecisionIds.add(messageId);
            this.globalCoordTurnActed = true;
            this.syncGlobalThreadState();
            this.deps.onBroadcastStudioDispatchUpdated?.([]);
            return {
              created: false,
              needsConfirmation: true,
              messageId,
              nextStep: "已向制作人发送项目创建确认卡，请立即结束本轮等待确认。",
            };
          }

          const created = await this.createProjectForGlobalCoordinator(
            input,
            input.authorUserId ?? null,
          );
          supersedePendingGlobalDecisionCards(this.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: this.globalTurnCreatedDecisionIds,
            reason: "已完成项目创建",
          });
          insertGlobalDispatchMessage(this.deps.db, {
            role: "dispatcher",
            kind: "text",
            contentMd: `已创建游戏项目「${created.name}」（引擎：${created.engineType}，slug：${created.slug}）。`,
            status: "sent",
            targetProjectIds: [created.projectId],
            payload: {
              createdProject: {
                id: created.projectId,
                name: created.name,
                slug: created.slug,
                engineType: created.engineType,
                workspacePath: created.workspacePath,
              },
            },
          });
          this.globalCoordTurnActed = true;
          this.syncProjectThreadState(created.projectId);
          this.syncGlobalThreadState();
          this.deps.onBroadcastDispatchUpdated?.(created.projectId);
          this.deps.onBroadcastStudioDispatchUpdated?.([created.projectId]);
          return {
            created: true,
            projectId: created.projectId,
            slug: created.slug,
            name: created.name,
            engineType: created.engineType,
            workspacePath: created.workspacePath,
            autoStarted: created.autoStarted,
            nextStep: `项目「${created.name}」（projectId=${created.projectId}）已就绪。如需立即在该项目下派发子 Worker，可直接调用 global_coord_route(accept, projectId="${created.projectId}")；否则可直接结束本轮。`,
          };
        },
        onGlobalCoordUpdateProjectStatus: ({ projectId, status }) => {
          this.globalCoordTurnActed = true;
          const existing = this.deps.projectService.requireProjectById(projectId);
          const updated = this.deps.projectService.setStatus(projectId, status);
          this.syncProjectThreadState(projectId);
          this.syncGlobalThreadState();
          this.deps.onBroadcastDispatchUpdated?.(projectId);
          this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
          return {
            ok: true,
            projectId: updated.id,
            name: updated.name,
            previousStatus: existing.status,
            status: updated.status,
          };
        },
        onGlobalCoordGetStudioHealth: async ({ allowedProjectIds }) => {
          const visibleProjects = this.deps.projectService
            .listProjects()
            .filter((p) => !allowedProjectIds || allowedProjectIds.has(p.id));
          const allTickets = this.engine.listAllTickets({ allowedProjectIds });
          const queuedTicketsCount = allTickets.filter(
            (t) => t.status === "queued",
          ).length;
          const runningTicketsCount = allTickets.filter(
            (t) =>
              t.status === "running" ||
              t.status === "ready_to_merge" ||
              t.status === "merging",
          ).length;
          const globalPendingCount = Number(
            (
              this.deps.db
                .prepare(
                  "SELECT COUNT(*) AS cnt FROM studio_dispatch_messages WHERE kind = 'decision_card' AND status = 'pending_decision'",
                )
                .get() as { cnt: number }
            ).cnt,
          );
          let projectPendingCount = 0;
          if (visibleProjects.length > 0) {
            const placeholders = visibleProjects.map(() => "?").join(", ");
            projectPendingCount = Number(
              (
                this.deps.db
                  .prepare(
                    `SELECT COUNT(*) AS cnt FROM dispatch_messages
                     WHERE project_id IN (${placeholders}) AND kind = 'decision_card' AND status = 'pending_decision'`,
                  )
                  .get(...visibleProjects.map((p) => p.id)) as { cnt: number }
              ).cnt,
            );
          }
          const providers =
            this.driver.getCachedProviders?.() ??
            (await this.driver.listProviders(false).catch(() => []));
          return {
            workerSlots: {
              used: this.slots.activeCount(),
              max: this.slots.getMaxSlots(),
              queued: queuedTicketsCount,
              runningTickets: runningTicketsCount,
            },
            providers: providers.map((p) => ({
              id: p.id,
              displayName: p.displayName,
              available: p.available,
              defaultModelId: p.defaultModelId ?? null,
              modelsCount: p.models?.length ?? 0,
            })),
            quotaCooldowns: this.quotaCooldowns.listActiveCooldowns(),
            pendingDecisionsCount: globalPendingCount + projectPendingCount,
            projectCount: visibleProjects.length,
            activeProjectCount: visibleProjects.filter((p) => p.status === "active")
              .length,
          };
        },
        onGlobalCoordListCapabilities: ({ projectId, category, limit }) => {
          const rawSkills = this.deps.skillService
            ? this.deps.skillService.listSkillsForProject(projectId)
            : [];
          const scoped = projectId
            ? rawSkills
            : rawSkills.filter((s) => s.scope === "studio");
          const filtered = scoped.filter(
            (s) =>
              s.status === "active" &&
              (!category || s.category === category),
          );
          const capLimit = limit ?? 40;
          return {
            capabilities: filtered.slice(0, capLimit).map((s) => ({
              id: s.id,
              slug: s.slug,
              name: s.name,
              scope: s.scope,
              category: s.category,
              description: s.description,
              engines: s.engines ?? [],
              taskTypes: s.taskTypes ?? [],
            })),
          };
        },
        onGlobalCoordGetTicketReport: ({ projectId, ticketId }) => {
          const ticket = this.engine.getTicket(ticketId);
          if (!ticket || ticket.projectId !== projectId) {
            throw new Error(
              `Ticket '${ticketId}' not found in project '${projectId}'`,
            );
          }
          try {
            const report = this.taskReports.getTaskReport(
              projectId,
              ticketId,
              this.resolveProjectRoot(projectId),
            );
            return {
              taskId: report.taskId,
              projectId: report.projectId,
              title: report.title,
              roleLabel: report.roleLabel,
              status: report.status,
              executiveSummary: report.executiveSummary,
              outcome: report.outcome,
              decisionsCount: report.decisions.length,
              technicalChoicesCount: report.technicalChoices.length,
              completenessScore: report.completeness.score,
              updatedAt: report.updatedAt,
            };
          } catch {
            return {
              taskId: ticket.id,
              projectId: ticket.projectId,
              title: ticket.title,
              roleLabel: ticket.roleLabel,
              status: ticket.status,
              executiveSummary:
                ticket.latestReport?.taskReport?.executiveSummary ??
                ticket.latestReport?.summary ??
                ticket.retainedReason ??
                "",
              outcome: ticket.latestReport?.taskReport?.outcome ?? null,
              decisionsCount:
                ticket.latestReport?.taskReport?.decisions?.length ?? 0,
              technicalChoicesCount:
                ticket.latestReport?.taskReport?.technicalChoices?.length ?? 0,
              completenessScore: 0,
              updatedAt: ticket.updatedAt,
            };
          }
        },
        onGlobalCoordRetryTicket: async ({ projectId, ticketId }) => {
          this.globalCoordTurnActed = true;
          await this.retryTicket(projectId, ticketId);
          this.syncGlobalThreadState();
          this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
          return {
            ok: true,
            ticketId,
            projectId,
            status: "queued",
          };
        },
        onGlobalCoordRequestStatus: async ({ ticketId }) => {
          return this.requestWorkerStatus(ticketId);
        },
        onCoordRequestStatus: async ({ ticketId }) => {
          return this.requestWorkerStatus(ticketId);
        },
        onWorkerReport: ({ projectId, ticketId, state, summary, humanAction, taskReport }) => {
          const t = this.engine.getTicket(ticketId);
          this.workerStreams.settleRunningToolCalls({
            projectId,
            ticketId,
            assignmentId: t?.activeAssignmentId ?? null,
            status: "completed",
            toolNameHint: "worker_report",
            onlyLatestMatching: true,
            liveActivity: this.activityTracker.get(ticketId),
          });
          if (state === "ready" || state === "failed" || state === "dropped") {
            this.workerStreams.flushActiveTurn(
              projectId,
              ticketId,
              t?.activeAssignmentId ?? null,
              null,
              null,
              { settleRunningToolsAs: state === "ready" ? "completed" : "failed" },
            );
          }
          if (taskReport) {
            try {
              this.taskReports.upsertTaskReport({
                projectId,
                taskId: ticketId,
                payload: {
                  ...taskReport,
                  executiveSummary:
                    taskReport.executiveSummary?.trim() || summary.trim().slice(0, 1000),
                },
                source: "structured",
                title: t?.title,
                roleLabel: t?.roleLabel,
                taskType: t?.taskType,
                workspaceRoot: this.resolveProjectRoot(projectId),
              });
            } catch {
              // 报告快照落盘异常不应阻塞主调度流程
            }
          }
          const capId = this.getTicketCapsuleId(ticketId);
          if (summary.trim()) {
            const reportSubject = humanAction?.trim()
              ? "question"
              : state === "progress"
                ? "progress"
                : state;
            this.workerStreams.recordProgressReport({
              projectId,
              ticketId,
              assignmentId: t?.activeAssignmentId ?? null,
              subject: reportSubject,
              body: humanAction?.trim()
                ? `${summary.trim()}\n\n> 需要确认：${humanAction.trim()}`
                : summary.trim(),
              liveActivity: this.activityTracker.get(ticketId),
            });
            if (state === "progress") {
              this.appendWorkerLiveLog(ticketId, {
                role: "assistant",
                subject: humanAction?.trim() ? "question" : "progress",
                body: summary.trim().slice(0, 600),
                createdAt: Date.now(),
              });
            }
          }

          if (humanAction?.trim()) {
            supersedePendingDecisionCards(this.deps.db, projectId, {
              ticketId,
              reason: "已被更新的工单确认替代",
            });
            this.activityTracker.onWaitingHuman(ticketId);
            this.scheduleWaitingHumanHibernation(ticketId);
            recordExecutionEvent(this.deps.db, {
              projectId,
              capsuleMessageId: capId,
              jobId: ticketId,
              kind: "worker_question",
              fromNodeId: `worker:${ticketId}`,
              toNodeId: "coordinator",
              actorRole: t?.roleLabel ?? "开发",
              agentId: t?.providerId ?? "antigravity",
              modelId: t?.modelId ?? null,
              effectiveModelLabel: t?.modelId || "默认模型",
              title: "子代理发起确认",
              detailMd: humanAction.trim().slice(0, 320),
              status: "needs_input",
            });
            const normalizedCard = normalizeProductDecisionCard({
              question: humanAction.trim(),
              options: ["确认并继续执行", "我补充具体要求"],
            });
            const projectDecisionMsgId = this.insertDispatchMessage(projectId, {
              role: "dispatcher",
              kind: "decision_card",
              contentMd: normalizedCard.question,
              status: "pending_decision",
              payload: {
                ticketId,
                workerJobId: ticketId,
                title: `工单 ${ticketId} 需要你的决策`,
                question: normalizedCard.question,
                ...(normalizedCard.truncatedCount > 0
                  ? { truncatedCount: normalizedCard.truncatedCount }
                  : {}),
                options: normalizedCard.options.map((label, idx) => ({
                  id: `opt_${idx + 1}`,
                  label,
                })),
              },
            });
            if (t?.originScope === "studio_global") {
              const projName =
                this.deps.projectService.getProjectById(projectId)?.name ??
                projectId;
              mirrorProjectDecisionCardToGlobal(this.deps.db, {
                projectId,
                projectName: projName,
                projectMessageId: projectDecisionMsgId,
                ticketId,
                title: `工单 ${ticketId} 需要你的决策`,
                question: normalizedCard.question,
                options: normalizedCard.options.map((label, idx) => ({
                  id: `opt_${idx + 1}`,
                  label,
                })),
              });
            }
          } else if (state === "failed" || state === "blocked") {
            supersedePendingDecisionCards(this.deps.db, projectId, {
              ticketId,
              reason: "关联工单已受阻或失败",
            });
            this.clearWaitingHumanTimer(ticketId);
            this.activityTracker.clear(ticketId);
            this.recoveryTracker.clear(ticketId);
            this.recordTerminalFailureArtifacts(
              projectId,
              ticketId,
              t ?? null,
              state,
              summary,
              state === "failed" ? "worker_report" : "blocked",
            );
          } else if (state === "dropped") {
            supersedePendingDecisionCards(this.deps.db, projectId, {
              ticketId,
              reason: "关联工单已取消",
            });
            this.clearWaitingHumanTimer(ticketId);
            this.activityTracker.clear(ticketId);
            this.recoveryTracker.clear(ticketId);
          } else if (state === "ready") {
            supersedePendingDecisionCards(this.deps.db, projectId, {
              ticketId,
              reason: "关联工单已完成",
            });
            this.clearWaitingHumanTimer(ticketId);
            this.activityTracker.clear(ticketId);
            this.recoveryTracker.clear(ticketId);
            if (t?.status === "merged") {
              this.finalizeSerialMergedTicket(projectId, t, summary);
            }
          } else {
            supersedePendingDecisionCards(this.deps.db, projectId, {
              ticketId,
              reason: "关联工单已继续推进",
            });
          }
          this.projectTicketState(ticketId);
        },
        onWorkerInputsRead: ({ projectId, ticketId, triggerIds }) => {
          this.workerStreams.updateDeliveryStatusByTriggers(
            projectId,
            ticketId,
            triggerIds,
            "read",
          );
        },
        onWorkerHandback: ({ projectId, ticketId, triggerId, reason }) => {
          this.insertDispatchMessage(projectId, {
            role: "system",
            kind: "text",
            contentMd: `工单 ${ticketId} 已将消息 ${triggerId} 退回总控重派：${reason}`,
            status: "sent",
            payload: { ticketId, triggerId, handback: true },
          });
          this.projectTicketState(ticketId);
        },
        onWorkerRequestMerge: ({ projectId, ticketId, summary, verificationEvidence, taskReport }) => {
          this.clearWaitingHumanTimer(ticketId);
          this.activityTracker.clear(ticketId);
          this.recoveryTracker.clear(ticketId);
          const t = this.engine.getTicket(ticketId);
          this.workerStreams.settleRunningToolCalls({
            projectId,
            ticketId,
            assignmentId: t?.activeAssignmentId ?? null,
            status: "completed",
            toolNameHint: "worker_request_merge",
            onlyLatestMatching: true,
          });
          this.workerStreams.flushActiveTurn(
            projectId,
            ticketId,
            t?.activeAssignmentId ?? null,
            null,
            null,
            { settleRunningToolsAs: "completed" },
          );
          if (taskReport) {
            try {
              this.taskReports.upsertTaskReport({
                projectId,
                taskId: ticketId,
                payload: {
                  ...taskReport,
                  executiveSummary:
                    taskReport.executiveSummary?.trim() || summary.trim().slice(0, 1000),
                  outcome: {
                    ...taskReport.outcome,
                    verification:
                      taskReport.outcome?.verification?.trim() ||
                      verificationEvidence?.trim() ||
                      "",
                  },
                },
                source: "structured",
                title: t?.title,
                roleLabel: t?.roleLabel,
                taskType: t?.taskType,
                workspaceRoot: this.resolveProjectRoot(projectId),
              });
            } catch {
              // 报告快照落盘异常不应阻塞合入队列
            }
          }
          if (t?.status === "merged") {
            this.finalizeSerialMergedTicket(projectId, t, summary);
          }
          this.projectTicketState(ticketId);
        },
        onWorkerConsultPeer: (input) => this.handleWorkerConsultPeer(input),
        onWorkerRequestReview: (input) =>
          this.handleWorkerRequestReview({ ...input, automaticPreMerge: false }),
        onWorkerDelegateStage: (input) => this.handleWorkerDelegateStage(input),
        onIntegratorResolved: ({ ticketId, summary, conflictCategory }) => {
          const resolve = this.pendingIntegrators.get(ticketId);
          if (resolve) {
            this.pendingIntegrators.delete(ticketId);
            resolve({
              resolved: true,
              summary,
              ...(conflictCategory === "non_functional"
                ? { conflictType: "non_functional" }
                : {}),
            });
          }
        },
        onIntegratorEscalate: ({
          ticketId,
          reason,
          conflictType,
          functionalConflictPoints,
          attemptedSteps,
          recommendedAction,
        }) => {
          const resolve = this.pendingIntegrators.get(ticketId);
          if (resolve) {
            this.pendingIntegrators.delete(ticketId);
            resolve({
              resolved: false,
              summary: reason,
              ...(conflictType ? { conflictType } : {}),
              ...(functionalConflictPoints ? { functionalConflictPoints } : {}),
              ...(attemptedSteps ? { attemptedSteps } : {}),
              ...(recommendedAction ? { recommendedAction } : {}),
            });
          }
        },
        onValidateDispatchTargetAndTags: (input) =>
          this.validateDispatchTargetAndTags(input),
      },
    });

    this.driver =
      deps.driver ??
      new AcpRuntimeDriver({
        dataDir: deps.config.dataDir,
        mcpGateway: this.mcpGateway,
        resolveProjectRoot: (projectId) => this.resolveProjectRoot(projectId),
      });

    this.registerEffectHandlers(initialSettings.maxConcurrentWorkers);
  }

  private readSettingsSnapshot(): StudioSettingsSnapshot {
    const row = this.deps.db
      .prepare("SELECT * FROM studio_settings WHERE id = 'default'")
      .get() as Record<string, unknown> | undefined;
    let parsedTaskRouting: unknown = {};
    if (typeof row?.task_routing_json === "string" && row.task_routing_json.trim()) {
      try {
        parsedTaskRouting = JSON.parse(row.task_routing_json);
      } catch {
        parsedTaskRouting = {};
      }
    }
    let parsedFallbackPolicy: unknown = {};
    if (
      typeof row?.model_fallback_policy_json === "string" &&
      row.model_fallback_policy_json.trim()
    ) {
      try {
        parsedFallbackPolicy = JSON.parse(row.model_fallback_policy_json);
      } catch {
        parsedFallbackPolicy = {};
      }
    }
    const parseJsonCol = (col: unknown): Record<string, unknown> => {
      if (typeof col === "string" && col.trim()) {
        try {
          const parsed = JSON.parse(col) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return {};
        }
      }
      return {};
    };
    const dispatcherAgent =
      typeof row?.dispatcher_agent === "string" && row.dispatcher_agent.trim()
        ? row.dispatcher_agent.trim()
        : "opencode2";
    const dispatcherModel =
      typeof row?.dispatcher_model === "string" ? row.dispatcher_model.trim() : "";
    const dispatcherEffort =
      typeof row?.dispatcher_effort === "string" ? row.dispatcher_effort.trim() : "";
    const workerAgent =
      typeof row?.worker_agent === "string" && row.worker_agent.trim()
        ? row.worker_agent.trim()
        : "antigravity";
    const workerModel =
      typeof row?.worker_model === "string" ? row.worker_model.trim() : "";
    const workerEffort =
      typeof row?.worker_effort === "string" ? row.worker_effort.trim() : "";
    const tierT1Model =
      typeof row?.tier_t1_model === "string" ? row.tier_t1_model.trim() : "";
    const tierT2Model =
      typeof row?.tier_t2_model === "string" ? row.tier_t2_model.trim() : "";
    const tierT3Model =
      typeof row?.tier_t3_model === "string" ? row.tier_t3_model.trim() : "";
    const taskRouting = normalizeTaskTypeRoutingConfig(parsedTaskRouting);
    const modelFallbackPolicy = normalizeModelFallbackPolicy(parsedFallbackPolicy);
    const dispatchPreset: DispatchPreset =
      row?.dispatch_preset === "quality" ||
      row?.dispatch_preset === "economy" ||
      row?.dispatch_preset === "custom"
        ? row.dispatch_preset
        : "balanced";
    const schemaVersion: 1 | 2 | 3 =
      row?.dispatch_schema_version === 3
        ? 3
        : row?.dispatch_schema_version === 2
          ? 2
          : 1;
    const effectiveV2 = resolveEffectiveDispatchSettings({
      dispatchSchemaVersion: schemaVersion,
      dispatchPreset,
      modelCatalogOverrides: normalizeModelCatalogOverrides(
        parseJsonCol(row?.model_catalog_overrides_json),
      ),
      capabilityPools: normalizeCapabilityPoolsConfig(
        parseJsonCol(row?.capability_pools_json),
      ),
      activityRouting: normalizeActivityRoutingConfig(
        parseJsonCol(row?.activity_routing_json),
        dispatchPreset,
      ),
      modelPool:
        schemaVersion === 3
          ? normalizeModelPoolConfig(parseJsonCol(row?.model_pool_json))
          : undefined,
      dispatcherAgent,
      dispatcherModel,
      dispatcherEffort,
      workerAgent,
      workerModel,
      workerEffort,
      tierT1Model,
      tierT2Model,
      tierT3Model,
      taskRouting,
      modelFallbackPolicy,
    });
    return {
      dispatcherAgent,
      dispatcherModel,
      dispatcherEffort,
      workerAgent,
      workerModel,
      workerEffort,
      outputLanguage: normalizeOutputLanguage(row?.output_language),
      trustLevel: (() => {
        const parsed = TrustLevelSchema.safeParse(row?.trust_level);
        return parsed.success ? parsed.data : "key_decisions";
      })(),
      tierT1Model,
      tierT2Model,
      tierT3Model,
      taskRouting,
      modelFallbackPolicy,
      dispatchSchemaVersion: effectiveV2.dispatchSchemaVersion,
      dispatchPreset: effectiveV2.dispatchPreset,
      modelCatalogOverrides: effectiveV2.modelCatalogOverrides,
      capabilityPools: effectiveV2.capabilityPools,
      activityRouting: effectiveV2.activityRouting,
      modelPool: effectiveV2.modelPool ?? DEFAULT_MODEL_POOL_CONFIG,
      maxConcurrentWorkers: Math.max(
        1,
        Number(row?.max_concurrent_workers ?? 3) || 3,
      ),
      maxAutoHealRounds:
        row?.max_auto_heal_rounds === undefined ||
        row?.max_auto_heal_rounds === null
          ? 2
          : Math.max(0, Math.min(10, Number(row.max_auto_heal_rounds))),
      mergeAutoL0: row?.merge_auto_l0 !== 0,
      mergeStrategy: row?.merge_strategy === "squash" ? "squash" : "no_ff",
    };
  }

  private registerEffectHandlers(maxConcurrentWorkers: number): void {
    this.effects.registerHandler(
      "route_turn",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          triggerId: string;
          text: string;
          attachmentIds?: string[];
          quotes?: ChatQuote[];
          isHandback?: boolean;
          fromTicketId?: string;
          reason?: string;
        };
        await this.handleRouteTurnEffect(p);
      },
      { concurrency: 1 },
    );

    this.effects.registerHandler(
      "explore_turn",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          triggerId: string;
          text: string;
          attachmentIds?: string[];
          quotes?: ChatQuote[];
          lane?: IntentLane;
          planId?: string;
          isRevision?: boolean;
          submittedAnnotationIds?: string[];
          producerNote?: string;
          questionAnswers?: Array<{
            questionId: string;
            question: string;
            answer: string;
          }>;
        };
        await this.handleExploreTurnEffect(p);
      },
      { concurrency: 1 },
    );

    this.effects.registerHandler(
      "route_global_turn",
      async (item) => {
        const p = item.payload as {
          triggerId: string;
          text: string;
          targetProjectIds?: string[];
          attachmentIds?: string[];
          quotes?: ChatQuote[];
          allowedProjectIds?: string[] | null;
          authorUserId?: string | null;
          canManageProjects?: boolean;
        };
        await this.handleRouteGlobalTurnEffect(p);
      },
      { concurrency: 1 },
    );

    this.effects.registerHandler(
      "launch_assignment",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          ticketId: string;
          assignmentId: string;
          priorityHuman?: boolean;
          isCrossCliHandoff?: boolean;
          handoffInteractionId?: string | null;
          recovery?: boolean;
        };
        await this.handleLaunchAssignmentEffect(p);
      },
      { concurrency: () => this.slots.getMaxSlots() + 1 },
    );
    this.effects.registerPrioritySorter("launch_assignment", (items) => {
      return [...items].sort((a, b) => {
        const pa = Boolean((a.payload as { priorityHuman?: boolean }).priorityHuman);
        const pb = Boolean((b.payload as { priorityHuman?: boolean }).priorityHuman);
        const scoreA = this.engine.computeCriticalPathLaunchScore(a.effectKey, pa);
        const scoreB = this.engine.computeCriticalPathLaunchScore(b.effectKey, pb);
        if (scoreB !== scoreA) return scoreB - scoreA;
        return a.seq - b.seq;
      });
    });

    this.effects.registerHandler(
      "deliver_input",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          ticketId: string;
        };
        await this.handleDeliverInputEffect(p.ticketId);
      },
      { concurrency: 4 },
    );

    this.effects.registerHandler(
      "merge_ticket",
      async (item) => {
        const p = item.payload as { projectId: string; ticketId: string };
        await this.handleMergeTicketEffect(p.projectId, p.ticketId);
      },
      { concurrency: 4 },
    );

    this.effects.registerHandler(
      "cleanup_worktree",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          ticketId: string;
          worktreePath: string | null;
          branchName: string | null;
        };
        const projectRoot = this.resolveProjectRoot(p.projectId);
        if (projectRoot) {
          await this.worktrees.removeWorktree({
            projectRoot,
            worktreePath: p.worktreePath,
            branchName: p.branchName,
          });
        }
        this.engine.markWorktreeCleaned(p.ticketId);
      },
      { concurrency: 2 },
    );

    this.effects.registerHandler(
      "stop_session",
      async (item) => {
        const p = item.payload as {
          sessionId: string;
          ticketId?: string;
          assignmentId?: string;
        };
        if (p.ticketId && p.assignmentId) {
          const currentTicket = this.engine.getTicket(p.ticketId);
          if (
            currentTicket &&
            currentTicket.activeAssignmentId &&
            currentTicket.activeAssignmentId !== p.assignmentId &&
            (currentTicket.status === "running" ||
              currentTicket.status === "queued" ||
              currentTicket.status === "waiting_human")
          ) {
            const currentAsg = this.engine.getAssignment(currentTicket.activeAssignmentId);
            if (!currentAsg?.driverSessionId || currentAsg.driverSessionId === p.sessionId) {
              return;
            }
          }
        }
        if (p.sessionId) {
          await this.driver.stopSession(p.sessionId);
          const tok = this.activeSessionTokens.get(p.sessionId);
          if (tok) {
            this.activeSessionTokens.delete(p.sessionId);
            this.mcpGateway.revokeToken(tok);
          }
        }
      },
      { concurrency: 4 },
    );

    // Seam 3: Org-domain effects run on independent handler slots (never touching WorkerSlots)
    const orgEffectHandler = async (item: import("./effects-queue.js").EffectRecord) => {
      await this.orgHooks?.handleOrgEffect?.(item);
    };
    this.effects.registerHandler("bot_turn", orgEffectHandler, { concurrency: 4 });
    this.effects.registerHandler("item_checkback", orgEffectHandler, { concurrency: 2 });
    this.effects.registerHandler("memory_freshness_sweep", orgEffectHandler, { concurrency: 1 });
    this.effects.registerHandler("memory_compaction", orgEffectHandler, { concurrency: 1 });
    this.effects.registerHandler("org_automation_tick", orgEffectHandler, { concurrency: 2 });
    this.effects.registerHandler("org_external_dispatch", orgEffectHandler, { concurrency: 2 });
  }

  async start(): Promise<void> {
    if (this.started || this.closed) return;
    this.started = true;
    await this.mcpGateway.start();
    const reconciled = this.engine.reconcileInterrupted();
    for (const tid of reconciled.reconciledMergedTicketIds) {
      const mergedTicket = this.engine.getTicket(tid);
      if (mergedTicket) {
        this.workerStreams.settleRunningToolCalls({
          projectId: mergedTicket.projectId,
          ticketId: tid,
          status: "completed",
        });
      }
      this.projectTicketState(tid);
      if (mergedTicket) {
        this.wakeDependentTickets(tid, mergedTicket.projectId);
      }
    }
    for (const tid of reconciled.reconciledTerminalTicketIds) {
      const terminalTicket = this.engine.getTicket(tid);
      if (terminalTicket) {
        this.workerStreams.settleRunningToolCalls({
          projectId: terminalTicket.projectId,
          ticketId: tid,
          status: terminalTicket.status === "merged" ? "completed" : "failed",
        });
      }
      this.projectTicketState(tid);
      if (terminalTicket) {
        this.engine.evaluateDependentsOfUpstream(tid, terminalTicket.projectId);
      }
    }
    if (reconciled.dependencyActions.length > 0) {
      this.handleDependencyEvaluationActions(reconciled.dependencyActions);
    }
    for (const tid of reconciled.recoveredTicketIds) {
      this.projectTicketState(tid);
    }
    const reconciledDecisions = reconcileStaleDecisionCards(this.deps.db);
    for (const pid of reconciledDecisions.affectedProjectIds) {
      this.syncProjectThreadState(pid);
    }
    this.syncGlobalThreadState();

    const threads = this.deps.db
      .prepare(
        "SELECT project_id, orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
      )
      .all() as Array<{ project_id: string; orca_repo_path: string | null }>;
    for (const row of threads) {
      if (row.orca_repo_path && fs.existsSync(row.orca_repo_path)) {
        try {
          await this.reconcileProjectExternalMerges(row.project_id);
        } catch {
          // Non-fatal startup external-merge reconciliation error
        }
        try {
          await this.worktrees.reconcileOrphanWorktrees({
            projectRoot: row.orca_repo_path,
            tickets: this.engine.listTickets(row.project_id),
          });
        } catch {
          // Non-fatal startup GC error on individual project paths
        }
      }
    }

    try {
      const startupSettings = this.readSettingsSnapshot();
      this.workerStreams.pruneExpiredStreamPayloads(
        startupSettings.modelFallbackPolicy.streamRetentionDays,
      );
    } catch {
      // Non-fatal startup stream retention pruning error
    }

    await this.effects.start();
    const shouldPrewarmOnStart = shouldEnableStartupWarmup({
      explicit: this.deps.enableStartupWarmup,
    });
    if (!this.closed && shouldPrewarmOnStart && this.driver.prewarmCoordinator) {
      void this.prewarmGlobalCoordinatorInBackground();
    }
  }

  private async prewarmGlobalCoordinatorInBackground(): Promise<void> {
    if (this.closed || !this.deps.db.open || !this.driver.prewarmCoordinator) {
      return;
    }
    try {
      ensureGlobalThreadRow(this.deps.db);
      const settings = this.readSettingsSnapshot();
      const threadOverride = this.deps.db
        .prepare(
          "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
        )
        .get() as
        | { dispatcher_agent: string | null; dispatcher_model: string | null }
        | undefined;
      const providerId =
        threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
      const modelId =
        threadOverride?.dispatcher_model?.trim() ||
        settings.dispatcherModel ||
        null;
      await this.driver.prewarmCoordinator({
        projectId: STUDIO_GLOBAL_COORD_KEY,
        role: "global_coordinator",
        allowedProjectIds: null,
        providerId,
        modelId,
      });
    } catch {
      // Best-effort background warmup; never block startup or user turns
    }
  }

  setUsageSummaryProvider(
    provider: () => Promise<SubscriptionUsageSummary | null>,
  ): void {
    this.usageSummaryProvider = provider;
  }

  setEvolutionService(evo: EvolutionService): void {
    this.harness.setEvolutionService(evo);
  }

  setProjectCreator(
    creator: (
      input: {
        name?: string;
        idea: string;
        engineType?: ProjectEngineType;
        genre?: GlobalCoordStarterGenre;
        artStyle?: string;
        localPath?: string;
        autoStart?: boolean;
      },
      userId: string,
    ) => Promise<{
      projectId: string;
      userMessage: unknown | null;
    }>,
  ): void {
    this.projectCreator = creator;
  }

  private async requestWorkerStatus(
    ticketId: string,
  ): Promise<{ asked: boolean; detail: string }> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket?.activeAssignmentId) {
      return { asked: false, detail: "No active assignment" };
    }
    const asg = this.engine.getAssignment(ticket.activeAssignmentId);
    if (!asg?.driverSessionId || asg.status !== "running") {
      return {
        asked: false,
        detail: `Assignment status is ${asg?.status ?? "none"}`,
      };
    }
    const outputLanguage = this.readSettingsSnapshot().outputLanguage;
    await this.driver.sendPrompt(
      asg.driverSessionId,
      [
        "请简短调用 `worker_report(state='progress', summary=...)` 汇报你当前的进度与下一步。",
        buildOutputLanguageReminder(outputLanguage),
      ].join("\n"),
    );
    return { asked: true, detail: "Status request sent to worker" };
  }

  private async createProjectForGlobalCoordinator(
    input: Pick<
      GlobalCoordCreateProjectArgs,
      "name" | "idea" | "engineType" | "genre" | "artStyle" | "localPath" | "autoStart"
    >,
    authorUserId: string | null,
  ): Promise<{
    projectId: string;
    name: string;
    slug: string;
    engineType: ProjectEngineType;
    workspacePath: string | null;
    autoStarted: boolean;
  }> {
    const resolvedUserId = authorUserId?.trim() || "admin";
    if (this.projectCreator) {
      const res = await this.projectCreator(
        {
          name: input.name,
          idea: input.idea,
          engineType: input.engineType ?? "web",
          genre: input.genre,
          artStyle: input.artStyle,
          localPath: input.localPath,
          autoStart: input.autoStart === true,
        },
        resolvedUserId,
      );
      const project = this.deps.projectService.requireProjectById(res.projectId);
      return {
        projectId: project.id,
        name: project.name,
        slug: project.slug,
        engineType: project.engineType,
        workspacePath: this.resolveProjectRoot(project.id),
        autoStarted: Boolean(res.userMessage),
      };
    }

    const baseSlug =
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "game";
    let slug = baseSlug;
    let idx = 2;
    while (this.deps.projectService.getProjectBySlug(slug)) {
      slug = `${baseSlug}-${idx}`;
      idx += 1;
    }
    const workspacePath = input.localPath?.trim()
      ? path.resolve(input.localPath.trim())
      : path.join(this.deps.config.dataDir, "games", slug);
    fs.mkdirSync(workspacePath, { recursive: true });
    const project = this.deps.projectService.createProject({
      slug,
      name: input.name.trim(),
      description: input.idea.trim().slice(0, 240),
      engineType: input.engineType ?? "web",
    });
    this.ensureThreadRow(project.id);
    this.deps.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET orca_repo_path = ?, active_goal = ?, updated_at = ?
         WHERE project_id = ?`,
      )
      .run(workspacePath, input.idea.trim(), Date.now(), project.id);
    return {
      projectId: project.id,
      name: project.name,
      slug: project.slug,
      engineType: project.engineType,
      workspacePath,
      autoStarted: false,
    };
  }

  listQuotaCooldowns(): QuotaPoolCooldown[] {
    return this.quotaCooldowns.listActiveCooldowns();
  }

  clearQuotaCooldown(poolKey: string): boolean {
    return this.quotaCooldowns.clearCooldown(poolKey);
  }

  listTicketInteractions(ticketId: string): SchedulingInteraction[] {
    return listTicketInteractions(this.deps.db, ticketId);
  }

  private async resolveEffectiveModelId(
    providerId: string,
    explicitModelId: string | null | undefined,
  ): Promise<string | null> {
    const trimmed = (explicitModelId ?? "").trim();
    if (trimmed) return trimmed;
    if (this.driver.getCachedProviders) {
      const cached = this.driver.getCachedProviders();
      const found = cached?.find((p) => p.id === providerId);
      return found?.defaultModelId?.trim() || null;
    }
    const providers = await this.driver.listProviders(false).catch(() => []);
    const found = providers.find((p) => p.id === providerId);
    return found?.defaultModelId?.trim() || null;
  }

  private extractPoolIdForTarget(
    providerId: string,
    modelId: string | null | undefined,
    errorText?: string | null,
  ): string {
    const desc = this.driver.getProviderDescriptor?.(providerId) ?? null;
    return resolveProviderFailoverProfile(desc, providerId).extractPoolId(
      modelId,
      errorText,
    );
  }

  private async getPoolCooldownForTarget(
    providerId: string,
    modelId: string | null | undefined,
    settings: StudioSettingsSnapshot,
  ): Promise<QuotaPoolCooldown | null> {
    if (!settings.modelFallbackPolicy.enabled) return null;
    const effectiveModel = await this.resolveEffectiveModelId(providerId, modelId);
    const profile = resolveProviderFailoverProfile(
      this.driver.getProviderDescriptor?.(providerId) ?? null,
      providerId,
    );
    const poolId = profile.extractPoolId(effectiveModel);
    const persisted = this.quotaCooldowns.isPoolCooled(providerId, poolId);
    if (persisted) return persisted;
    if (!this.usageSummaryProvider) return null;
    const summary = await this.usageSummaryProvider().catch(() => null);
    return this.quotaCooldowns.checkLiveUsageBuffer(
      providerId,
      poolId,
      summary,
      settings.modelFallbackPolicy.safetyBufferPercent,
      profile,
      effectiveModel,
    );
  }

  private collectTicketVisitedPools(ticketId: string): {
    visitedPools: Set<string>;
    handoffCount: number;
  } {
    const interactions = listTicketInteractions(this.deps.db, ticketId).filter(
      (x) => x.kind === "handoff",
    );
    const visitedPools = new Set<string>();
    for (const inter of interactions) {
      const fromPool = this.extractPoolIdForTarget(
        inter.fromProviderId,
        inter.fromModelId,
      );
      visitedPools.add(
        this.quotaCooldowns.buildPoolKey(inter.fromProviderId, fromPool),
      );
      const toPool = this.extractPoolIdForTarget(
        inter.toProviderId,
        inter.toModelId,
      );
      visitedPools.add(
        this.quotaCooldowns.buildPoolKey(inter.toProviderId, toPool),
      );
    }
    return { visitedPools, handoffCount: interactions.length };
  }

  registerImageGenProvider(provider: ImageGenCapabilityProvider): () => void {
    return this.imageGenRegistry.register(provider);
  }

  private augmentProvidersWithCapabilities(
    providers: ReadonlyArray<DiscoveredProviderInfo>,
  ): DiscoveredProviderInfo[] {
    return this.imageGenRegistry.augmentProviders(providers);
  }

  private collectTicketTriggerIds(
    ticket: Pick<SchedulingTicket, "id" | "originMessageId">,
    extraTriggerIds?: ReadonlyArray<string | null | undefined>,
  ): string[] {
    const ids = new Set<string>();
    if (ticket.originMessageId?.trim()) {
      ids.add(ticket.originMessageId.trim());
    }
    for (const extra of extraTriggerIds ?? []) {
      if (extra?.trim()) ids.add(extra.trim());
    }
    try {
      const rows = this.deps.db
        .prepare("SELECT trigger_id FROM scheduling_inputs WHERE ticket_id = ?")
        .all(ticket.id) as Array<{ trigger_id: string }>;
      for (const row of rows) {
        if (row.trigger_id?.trim()) ids.add(row.trigger_id.trim());
      }
    } catch {
      // ignore if table unavailable in minimal test fixtures
    }
    return Array.from(ids);
  }

  private async resolveCapabilityDispatch(input: {
    request: DispatchRequest;
    settings?: StudioSettingsSnapshot;
    extraCooledPools?: ReadonlySet<string>;
    dailyBudgetExceeded?: boolean;
    forceRefreshProviders?: boolean;
    modelPoolOverride?: ModelPoolConfig;
  }): Promise<DispatchDecisionRecord> {
    const settings = input.settings ?? this.readSettingsSnapshot();
    const rawProviders =
      !input.forceRefreshProviders && this.driver.getCachedProviders
        ? this.driver.getCachedProviders() ??
          (await this.driver.listProviders(false).catch(() => []))
        : await this.driver.listProviders(Boolean(input.forceRefreshProviders)).catch(() => []);
    this.lastKnownProviders = rawProviders;
    const providers = this.augmentProvidersWithCapabilities(rawProviders);
    const profilesByProvider = new Map<
      string,
      ReturnType<typeof resolveProviderFailoverProfile>
    >();
    if (input.request.currentTarget?.providerId) {
      const pid = input.request.currentTarget.providerId;
      profilesByProvider.set(
        pid,
        resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(pid) ?? null,
          pid,
        ),
      );
    }
    for (const prov of providers) {
      profilesByProvider.set(
        prov.id,
        resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(prov.id) ?? null,
          prov.id,
        ),
      );
    }
    const usageSummary = this.usageSummaryProvider
      ? await this.usageSummaryProvider().catch(() => null)
      : null;
    const effectiveV2 = resolveEffectiveDispatchSettings(settings, providers);
    const useModelPool =
      input.modelPoolOverride !== undefined ||
      settings.dispatchSchemaVersion === 3 ||
      (input.request.activity === undefined &&
        Array.isArray(input.request.requiredTags) &&
        input.request.requiredTags.length > 0);
    return this.capabilityDispatchResolver.resolve(input.request, {
      providers,
      profilesByProvider,
      cooldowns: this.quotaCooldowns,
      extraCooledPools: input.extraCooledPools,
      usageSummary,
      dailyBudgetExceeded: input.dailyBudgetExceeded,
      policy: settings.modelFallbackPolicy,
      capabilityPools: effectiveV2.capabilityPools,
      activityRouting: effectiveV2.activityRouting,
      catalogOverrides: effectiveV2.modelCatalogOverrides,
      ...(useModelPool
        ? {
            modelPool:
              input.modelPoolOverride ??
              (settings.dispatchSchemaVersion === 3
                ? settings.modelPool
                : effectiveV2.modelPool ?? DEFAULT_MODEL_POOL_CONFIG),
          }
        : {}),
      imageGenRegistry: this.imageGenRegistry,
      maxHandoffHops: DEFAULT_MAX_HANDOFF_HOPS,
    });
  }

  private async resolveFailoverForTarget(input: {
    currentProviderId: string;
    currentModelId: string | null;
    currentEffort?: string | null;
    activity?: DispatchActivityId;
    difficulty?: TaskDifficulty;
    requiredCapabilities?: ModelCapabilityId[];
    hasImages?: boolean;
    taskType: SchedulingTaskType;
    ticketModelTier?: "t1" | "t2" | "t3" | null;
    settings: StudioSettingsSnapshot;
    visitedPools?: ReadonlySet<string>;
    handoffCount?: number;
  }): Promise<FailoverResolutionResult & { dispatchDecision?: DispatchDecisionRecord }> {
    const activity: DispatchActivityId =
      input.activity ??
      (input.taskType === "design"
        ? "explore_decide"
        : input.taskType === "frontend_ui"
          ? "ui_visual"
          : input.taskType === "qa_verify"
            ? "verify_review"
            : input.taskType === "docs_ops"
              ? "quick_assist"
              : input.taskType === "integration"
                ? "merge_resolve"
                : input.taskType === "art_audio"
                  ? "image_create"
                  : "code_build");
    const currentIsFreeTier = Boolean(
      input.currentModelId?.trim() &&
        inferBuiltinModelProfile(input.currentModelId.trim()).defaultTier === "free",
    );
    const difficulty: TaskDifficulty =
      input.difficulty ??
      (input.ticketModelTier === "t3"
        ? "high"
        : input.ticketModelTier === "t1"
          ? "low"
          : input.activity === "dispatch_coordinate" && currentIsFreeTier
            ? "low"
            : "medium");
    const decision = await this.resolveCapabilityDispatch({
      settings: input.settings,
      request: {
        activity,
        difficulty,
        ...(input.requiredCapabilities && input.requiredCapabilities.length > 0
          ? { requiredCapabilities: input.requiredCapabilities }
          : {}),
        phase: "quota_failover",
        currentTarget: {
          providerId: input.currentProviderId,
          modelId: input.currentModelId,
          effort: input.currentEffort ?? null,
        },
        visitedPools: input.visitedPools,
        handoffCount: input.handoffCount,
        contextHints: {
          ...(input.hasImages ? { hasImages: true } : {}),
        },
      },
    });
    if (decision.resolved && decision.selected) {
      return {
        switched: true,
        mode: decision.selected.switchMode ?? "cross_cli_handoff",
        source:
          decision.selectionSource === "same_cli_same_model_pool"
            ? "same_cli_same_model"
            : decision.selectionSource === "cross_cli_same_model"
              ? "cross_cli_same_model"
              : "global_fallback",
        providerId: decision.selected.providerId,
        modelId: decision.selected.modelId,
        modelEffort: decision.selected.effort,
        modelTier: modelTierToLegacyTier(decision.selected.effectiveTier),
        poolKey: decision.selected.poolKey,
        requiredTier: modelTierToLegacyTier(decision.effectiveRequirement.minTier),
        skippedCandidates: [],
        dispatchDecision: decision,
      };
    }
    return {
      switched: false,
      stopReason: !input.settings.modelFallbackPolicy.enabled
        ? "disabled"
        : (input.handoffCount ?? 0) >= DEFAULT_MAX_HANDOFF_HOPS
          ? "max_hops_reached"
          : "no_qualified_candidate",
      requiredTier: modelTierToLegacyTier(decision.effectiveRequirement.minTier),
      skippedCandidates: [],
      userMessage: decision.reasonSummary,
      dispatchDecision: decision,
    };
  }

  getQuotaCooldownRegistry(): QuotaCooldownRegistry {
    return this.quotaCooldowns;
  }

  assertSelectedModelOrThrow(
    providerId: string | null | undefined,
    modelId?: string | null,
  ): void {
    const settings = this.readSettingsSnapshot();
    if (settings.dispatchSchemaVersion !== 3) return;
    if (!isTargetAllowedByPool(settings.modelPool, providerId, modelId)) {
      const selected = settings.modelPool.entries.map(
        (e) => `${e.providerId}/${e.modelId}`,
      );
      const targetLabel = modelId?.trim()
        ? `${providerId ?? ""}/${modelId.trim()}`
        : providerId ?? "";
      throw new ServiceError(
        `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${selected.join(", ") || "(空)"}`,
        400,
        "MODEL_NOT_SELECTED",
      );
    }
  }

  validateDispatchTargetAndTags(input: {
    providerId?: string | null;
    modelId?: string | null;
    requiredTags?: ReadonlyArray<ModelCapabilityId>;
    requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  }): { ok: true } | { ok: false; code: string; message: string } {
    const settings = this.readSettingsSnapshot();
    const activeCustom = settings.modelPool.customTags.map((t) => t.id);
    const activeCustomSet = new Set(activeCustom);
    const allTags = [...(input.requiredTags ?? []), ...(input.requiredCapabilities ?? [])];
    for (const tag of allTags) {
      if (tag.startsWith("custom:") && !activeCustomSet.has(tag)) {
        return {
          ok: false,
          code: "UNKNOWN_CUSTOM_TAG",
          message: `未知自定义标签 '${tag}'。当前已定义自定义标签：${activeCustom.join(", ") || "(无)"}；核心能力列：${MATRIX_CORE_CAPABILITIES.join(", ")}`,
        };
      }
    }
    const prov = input.providerId?.trim() || "";
    const model = input.modelId?.trim() || "";
    if (settings.dispatchSchemaVersion === 3 && (prov || model)) {
      const allowed = prov
        ? isTargetAllowedByPool(settings.modelPool, prov, model)
        : settings.modelPool.entries.some(
            (e) => e.modelId.toLowerCase() === model.toLowerCase(),
          );
      if (!allowed) {
        const selected = settings.modelPool.entries.map(
          (e) => `${e.providerId}/${e.modelId}`,
        );
        const targetLabel = prov ? `${prov}${model ? `/${model}` : ""}` : model;
        return {
          ok: false,
          code: "MODEL_NOT_SELECTED",
          message: `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${selected.join(", ") || "(空)"}；核心能力列：${MATRIX_CORE_CAPABILITIES.join(", ")}`,
        };
      }
    }
    return { ok: true };
  }

  async getModelCatalogWithContext(forceRefresh = false): Promise<{
    catalog: EffectiveModelCatalogResult;
    augmentedProviders: DiscoveredProviderInfo[];
    profilesByProvider: Map<string, ReturnType<typeof resolveProviderFailoverProfile>>;
    usageSummary: SubscriptionUsageSummary | null;
  }> {
    const settings = this.readSettingsSnapshot();
    const rawProviders = await this.driver.listProviders(forceRefresh).catch(() => []);
    this.lastKnownProviders = rawProviders;
    const providers = this.augmentProvidersWithCapabilities(rawProviders);
    const profilesByProvider = new Map<
      string,
      ReturnType<typeof resolveProviderFailoverProfile>
    >();
    for (const p of providers) {
      profilesByProvider.set(
        p.id,
        resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(p.id) ?? null,
          p.id,
        ),
      );
    }
    const usageSummary = this.usageSummaryProvider
      ? await this.usageSummaryProvider().catch(() => null)
      : null;
    // Fix v2 bug: pass augmented providers (with native_image_gen from ImageGenCapabilityRegistry)
    const catalog = buildEffectiveModelCatalog({
      providers,
      profilesByProvider,
      catalogOverrides: settings.modelCatalogOverrides,
      imageGenRegistry: this.imageGenRegistry,
    });
    return { catalog, augmentedProviders: providers, profilesByProvider, usageSummary };
  }

  async getModelCatalog(forceRefresh = false): Promise<EffectiveModelCatalogResult> {
    const { catalog } = await this.getModelCatalogWithContext(forceRefresh);
    return catalog;
  }

  async simulateDispatch(
    request: DispatchRequest,
    options?: {
      simulateCooledPools?: string[];
      dailyBudgetExceeded?: boolean;
      modelPoolOverride?: ModelPoolConfig;
    },
  ): Promise<DispatchDecisionRecord> {
    return this.resolveCapabilityDispatch({
      request,
      extraCooledPools: options?.simulateCooledPools
        ? new Set(options.simulateCooledPools)
        : undefined,
      dailyBudgetExceeded: options?.dailyBudgetExceeded,
      modelPoolOverride: options?.modelPoolOverride,
    });
  }

  private recordAndAnnounceWorkerHandoff(input: {
    ticket: SchedulingTicket;
    fromAssignmentId: string | null;
    fromProviderId: string;
    fromModelId: string | null;
    toProviderId: string;
    toModelId: string;
    toTier: "t1" | "t2" | "t3";
    reason: string;
    detailText: string;
    dispatchDecision?: DispatchDecisionRecord | null;
  }): SchedulingInteraction {
    const entries = this.workerStreams.listEntries(input.ticket.id, { limit: 1 });
    const latestEntry = this.deps.db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
      )
      .get(input.ticket.id) as { max_seq: number } | undefined;
    const fromSeq = latestEntry?.max_seq ?? (entries.length > 0 ? entries[entries.length - 1]!.seq : 0);
    const inter = recordSchedulingInteraction(this.deps.db, {
      projectId: input.ticket.projectId,
      ticketId: input.ticket.id,
      kind: "handoff",
      fromAssignmentId: input.fromAssignmentId,
      fromProviderId: input.fromProviderId,
      fromModelId: input.fromModelId,
      toProviderId: input.toProviderId,
      toModelId: input.toModelId,
      fromSeq,
      toSeq: fromSeq,
      reason: input.reason,
      summary: { detailText: input.detailText },
    });
    this.workerStreams.recordSystemEvent({
      projectId: input.ticket.projectId,
      ticketId: input.ticket.id,
      assignmentId: input.fromAssignmentId,
      subject: "handoff",
      body: input.detailText,
    });
    recordExecutionEvent(this.deps.db, {
      projectId: input.ticket.projectId,
      capsuleMessageId: this.getTicketCapsuleId(input.ticket.id),
      jobId: input.ticket.id,
      kind: "worker_handoff",
      fromNodeId: `worker:${input.ticket.id}`,
      toNodeId: `peer:${input.ticket.id}:${input.toProviderId}`,
      actorRole: input.ticket.roleLabel,
      agentId: input.toProviderId,
      modelId: input.toModelId,
      effectiveModelLabel: input.toModelId,
      modelTier: input.toTier,
      title: `额度上限自动交接：${input.ticket.title}`,
      detailMd: input.detailText.slice(0, 320),
      status: "queued",
      ...(input.dispatchDecision
        ? { payload: { dispatchDecision: input.dispatchDecision } }
        : {}),
    });
    return inter;
  }

  private async runPeerReadOnlyTurn(input: {
    projectId: string;
    ticket: SchedulingTicket;
    providerId: string;
    modelId: string | null;
    modelEffort?: string | null;
    prompt: string;
    images?: PromptImageInput[];
    cwd: string;
  }): Promise<string> {
    const peerToken = this.mcpGateway.issueToken({
      role: "peer",
      projectId: input.projectId,
      ticketId: input.ticket.id,
      assignmentId: input.ticket.activeAssignmentId ?? undefined,
    });
    const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(peerToken);
    const timeoutMs = this.deps.consultTimeoutMs ?? 120_000;
    let peerSessionId: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
      const turnPromise = this.driver.startSession({
        projectId: input.projectId,
        role: "peer",
        providerId: input.providerId,
        modelId: input.modelId,
        ...(input.modelEffort ? { modelEffort: input.modelEffort } : {}),
        cwd: input.cwd,
        ticketId: input.ticket.id,
        assignmentId: input.ticket.activeAssignmentId ?? undefined,
        initialPrompt: input.prompt,
        ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
        mcpToken: peerToken,
        mcpHttpUrl,
        sandboxPolicy: {
          ...PEER_READONLY_SANDBOX_POLICY,
          allowedWorkspaceRoot: input.cwd,
          ...(input.images && input.images.length > 0
            ? { allowedReadOnlyPaths: input.images.map((img) => img.absPath) }
            : {}),
        },
        onSessionCreated: (sid) => {
          peerSessionId = sid;
        },
      });
      const handle = await Promise.race([
        turnPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Peer session timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          timer.unref?.();
        }),
      ]);
      peerSessionId = peerSessionId ?? handle.sessionId;
      return handle.text;
    } finally {
      if (timer) clearTimeout(timer);
      if (peerSessionId) {
        await this.driver.stopSession(peerSessionId).catch(() => undefined);
      }
      this.mcpGateway.revokeToken(peerToken);
    }
  }

  private async buildCollaborationContext(ticket: SchedulingTicket) {
    const settings = this.readSettingsSnapshot();
    const rawProviders = await this.driver.listProviders(false).catch(() => []);
    this.lastKnownProviders = rawProviders;
    const providers = this.augmentProvidersWithCapabilities(rawProviders);
    const profilesByProvider = new Map<
      string,
      ReturnType<typeof resolveProviderFailoverProfile>
    >();
    for (const p of providers) {
      profilesByProvider.set(
        p.id,
        resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(p.id) ?? null,
          p.id,
        ),
      );
    }
    const usageSummary = this.usageSummaryProvider
      ? await this.usageSummaryProvider().catch(() => null)
      : null;
    const cwd =
      (ticket.worktreePath && fs.existsSync(ticket.worktreePath)
        ? ticket.worktreePath
        : this.resolveProjectRoot(ticket.projectId)) ??
      resolveUnboundProjectScratchDir(this.deps.config.dataDir, ticket.projectId);
    return { settings, providers, profilesByProvider, usageSummary, cwd };
  }

  private async handleWorkerConsultPeer(input: {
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
  }): Promise<{
    interactionId: string;
    providerId: string;
    modelId: string | null;
    advice: string;
  }> {
    const ticket = this.engine.getTicket(input.ticketId);
    if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
    const ctx = await this.buildCollaborationContext(ticket);
    if (!ctx.settings.modelFallbackPolicy.crossCliConsultEnabled) {
      throw new Error("跨 CLI 专家会诊功能当前已在设置中关闭");
    }
    const priorConsults = listTicketInteractions(this.deps.db, ticket.id).filter(
      (i) => i.kind === "consult",
    );
    const maxConsults = ctx.settings.modelFallbackPolicy.maxConsultsPerTicket;
    if (priorConsults.length >= maxConsults) {
      throw new Error(`工单专家会诊次数已达上限（${maxConsults} 次）`);
    }

    const consultVisual = collectConsultVisualAttachments({
      db: this.deps.db,
      attachments: this.attachments,
      ticket,
      ticketTriggerIds: this.collectTicketTriggerIds(ticket),
      worktreeCwd: ctx.cwd,
      projectRoot: this.resolveProjectRoot(ticket.projectId),
      artifactsDir: path.resolve(this.deps.config.dataDir, "artifacts"),
      explicitScreenshotPaths: input.screenshotPaths,
      focusFiles: input.focusFiles,
      includeTicketImages: input.includeTicketImages,
      targetActivity: input.targetActivity,
      requiredCapabilities: input.requiredCapabilities,
    });

    const picked = selectConsultPeer({
      authorProviderId: ticket.providerId,
      authorModelId: ticket.modelId,
      ticketTaskType: ticket.taskType,
      ticketModelTier: ticket.modelTier,
      targetTaskType: input.targetTaskType,
      targetActivity: input.targetActivity,
      requiredCapabilities: input.requiredCapabilities,
      hasImages: consultVisual.hasImages,
      catalogOverrides: ctx.settings.modelCatalogOverrides,
      capabilityPools: ctx.settings.capabilityPools,
      activityRouting: ctx.settings.activityRouting,
      dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
      modelPool: ctx.settings.modelPool,
      explicitTargetProviderId: input.targetProviderId,
      explicitTargetModelId: input.targetModelId,
      policy: ctx.settings.modelFallbackPolicy,
      taskRouting: ctx.settings.taskRouting,
      providers: ctx.providers,
      profilesByProvider: ctx.profilesByProvider,
      cooldowns: this.quotaCooldowns,
      usageSummary: ctx.usageSummary,
    });
    if (!picked) {
      throw new Error(
        consultVisual.hasImages || input.requiredCapabilities?.includes("vision")
          ? "当前没有具备视觉能力（vision）的可用跨 CLI 专家节点可用于会诊，未静默降级为纯文本模型"
          : "当前没有可用的健康跨 CLI 专家节点可用于会诊",
      );
    }

    const prompt = buildConsultPrompt({
      ticketId: ticket.id,
      title: ticket.title,
      mandate: ticket.mandate,
      question: input.question,
      focusFiles: input.focusFiles,
      attachedImages: consultVisual.images,
      outputLanguage: ctx.settings.outputLanguage,
    });
    const advice = await this.runPeerReadOnlyTurn({
      projectId: input.projectId,
      ticket,
      providerId: picked.providerId,
      modelId: picked.modelId || null,
      modelEffort: picked.modelEffort ?? null,
      prompt,
      images: consultVisual.images,
      cwd: ctx.cwd,
    });

    const latestSeqRow = this.deps.db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
      )
      .get(ticket.id) as { max_seq: number } | undefined;
    const seq = latestSeqRow?.max_seq ?? 0;

    const inter = recordSchedulingInteraction(this.deps.db, {
      projectId: input.projectId,
      ticketId: ticket.id,
      kind: "consult",
      fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      fromProviderId: ticket.providerId,
      fromModelId: ticket.modelId,
      toProviderId: picked.providerId,
      toModelId: picked.modelId || null,
      fromSeq: seq,
      toSeq: seq,
      reason: "worker_consult_peer",
      summary: {
        question: input.question.slice(0, 400),
        advicePreview: advice.slice(0, 500),
      },
    });
    this.workerStreams.recordSystemEvent({
      projectId: input.projectId,
      ticketId: ticket.id,
      assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      subject: "consult",
      body: `跨 CLI 专家会诊 [${picked.providerId}${picked.modelId ? ` / ${picked.modelId}` : ""}]：${advice.slice(0, 180)}`,
    });
    recordExecutionEvent(this.deps.db, {
      projectId: input.projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticket.id),
      jobId: ticket.id,
      kind: "worker_consult",
      fromNodeId: `worker:${ticket.id}`,
      toNodeId: `peer:${ticket.id}:${picked.providerId}`,
      actorRole: "专家会诊",
      agentId: picked.providerId,
      modelId: picked.modelId || null,
      effectiveModelLabel: picked.modelId || "默认模型",
      modelTier: picked.modelTier,
      title: `跨 CLI 只读会诊 (${picked.providerId})`,
      detailMd: `${input.question.slice(0, 160)} -> ${advice.slice(0, 140)}`,
      status: "done",
    });
    this.deps.onBroadcastDispatchUpdated?.(input.projectId);

    return {
      interactionId: inter.id,
      providerId: picked.providerId,
      modelId: picked.modelId || null,
      advice,
    };
  }

  private async handleWorkerRequestReview(input: {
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
    automaticPreMerge?: boolean;
  }): Promise<BlindReviewResult> {
    const ticket = this.engine.getTicket(input.ticketId);
    if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
    const ctx = await this.buildCollaborationContext(ticket);
    const visualCtx = collectReviewVisualAttachments({
      db: this.deps.db,
      attachments: this.attachments,
      ticket,
      ticketTriggerIds: this.collectTicketTriggerIds(ticket),
      worktreeCwd: ctx.cwd,
      projectRoot: this.resolveProjectRoot(ticket.projectId),
      artifactsDir: path.resolve(this.deps.config.dataDir, "artifacts"),
      explicitScreenshotPaths: input.screenshotPaths,
      explicitVisualReview: input.visualReview,
      explicitRequiredCapabilities: input.requiredCapabilities,
    });
    const isVisualReview = visualCtx.isVisualReview;

    const reviewer = selectHeterogeneousReviewer({
      authorProviderId: ticket.providerId,
      authorModelId: ticket.modelId,
      ticketTaskType: ticket.taskType,
      ticketModelTier: ticket.modelTier,
      requiredCapabilities: input.requiredCapabilities,
      visualReview: isVisualReview,
      hasImages: visualCtx.hasImages,
      catalogOverrides: ctx.settings.modelCatalogOverrides,
      capabilityPools: ctx.settings.capabilityPools,
      activityRouting: ctx.settings.activityRouting,
      dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
      modelPool: ctx.settings.modelPool,
      explicitTargetProviderId: input.targetProviderId,
      explicitTargetModelId: input.targetModelId,
      policy: ctx.settings.modelFallbackPolicy,
      taskRouting: ctx.settings.taskRouting,
      providers: ctx.providers,
      profilesByProvider: ctx.profilesByProvider,
      cooldowns: this.quotaCooldowns,
      usageSummary: ctx.usageSummary,
    });
    if (!reviewer) {
      throw new Error(
        isVisualReview
          ? "当前没有具备视觉能力（vision）的可用异构 CLI / 模型可用于视觉盲审，未静默降级为纯文本评审"
          : "当前没有可用的异构 CLI / 模型可用于独立盲审",
      );
    }

    const prompt = buildBlindReviewPrompt({
      ticketId: ticket.id,
      title: ticket.title,
      mandate: ticket.mandate,
      worktreeCwd: ctx.cwd,
      baseGitRef: ticket.baseGitRef,
      focusAreas: input.focusAreas,
      sprintContract: ticket.sprintContract,
      tasteProfileMd: this.harness.buildTastePromptBlock(
        this.resolveProjectRoot(ticket.projectId),
      ),
      workspaceMode: ticket.workspaceMode,
      attachedImages: visualCtx.images,
      isVisualReview,
      outputLanguage: ctx.settings.outputLanguage,
    });
    const rawReviewText = await this.runPeerReadOnlyTurn({
      projectId: input.projectId,
      ticket,
      providerId: reviewer.providerId,
      modelId: reviewer.modelId || null,
      modelEffort: reviewer.modelEffort ?? null,
      prompt,
      images: visualCtx.images,
      cwd: ctx.cwd,
    });

    const gitSnap = collectWorktreeGitSnapshot(ctx.cwd, ticket.baseGitRef);
    const provisional = parseBlindReviewResponse(rawReviewText, {
      interactionId: "pending",
      reviewerProviderId: reviewer.providerId,
      reviewerModelId: reviewer.modelId || null,
    });
    const isRejected =
      provisional.verdict === "block" ||
      (provisional.verdict === "request_changes" &&
        (provisional.severity === "p1" || provisional.severity === "hard_fail"));
    const reason = input.automaticPreMerge
      ? isRejected
        ? "auto_pre_merge_review_rejected"
        : "auto_pre_merge_review_passed"
      : "worker_request_review";

    const inter = recordSchedulingInteraction(this.deps.db, {
      projectId: input.projectId,
      ticketId: ticket.id,
      kind: "review",
      fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      fromProviderId: ticket.providerId,
      fromModelId: ticket.modelId,
      toProviderId: reviewer.providerId,
      toModelId: reviewer.modelId || null,
      gitSha: gitSnap.headSha,
      reason,
      summary: {
        verdict: provisional.verdict,
        severity: provisional.severity,
        summary: provisional.summary,
        findings: provisional.findings,
        automaticPreMerge: Boolean(input.automaticPreMerge),
        visualReview: isVisualReview,
        attachedImageCount: visualCtx.images.length,
        ...(reviewer.decision ? { dispatchDecision: reviewer.decision } : {}),
      },
    });
    const result: BlindReviewResult = {
      ...provisional,
      interactionId: inter.id,
    };

    this.workerStreams.recordSystemEvent({
      projectId: input.projectId,
      ticketId: ticket.id,
      assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      subject: "review",
      body: `异构盲审 [${reviewer.providerId}${reviewer.modelId ? ` / ${reviewer.modelId}` : ""}] verdict=${result.verdict} (${result.severity})：${result.summary}`,
    });
    recordExecutionEvent(this.deps.db, {
      projectId: input.projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticket.id),
      jobId: ticket.id,
      kind: "worker_review",
      fromNodeId: `worker:${ticket.id}`,
      toNodeId: `peer:${ticket.id}:${reviewer.providerId}`,
      actorRole: "异构盲审",
      agentId: reviewer.providerId,
      modelId: reviewer.modelId || null,
      effectiveModelLabel: reviewer.modelId || "默认模型",
      modelTier: reviewer.modelTier,
      title: `异构独立盲审 (${result.verdict})`,
      detailMd: result.summary.slice(0, 320),
      status: result.verdict === "approve" ? "passed" : "warning",
      ...(reviewer.decision || isVisualReview || visualCtx.images.length > 0
        ? {
            payload: {
              ...(reviewer.decision ? { dispatchDecision: reviewer.decision } : {}),
              visualReview: isVisualReview,
              attachedImageCount: visualCtx.images.length,
            },
          }
        : {}),
    });
    this.deps.onBroadcastDispatchUpdated?.(input.projectId);
    return result;
  }

  private async handleWorkerDelegateStage(input: {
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
  }): Promise<{
    interactionId: string;
    targetProviderId: string;
    targetModelId: string;
  }> {
    const ticket = this.engine.getTicket(input.ticketId);
    if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
    const ctx = await this.buildCollaborationContext(ticket);
    if (!ctx.settings.modelFallbackPolicy.crossCliDelegateEnabled) {
      throw new Error("跨 CLI 专业阶段接棒功能当前已在设置中关闭");
    }
    const priorDelegates = listTicketInteractions(this.deps.db, ticket.id).filter(
      (i) => i.kind === "delegate",
    );
    const maxDelegates = ctx.settings.modelFallbackPolicy.maxDelegatesPerTicket;
    if (priorDelegates.length >= maxDelegates) {
      throw new Error(`工单跨 CLI 阶段交棒次数已达上限（${maxDelegates} 次）`);
    }

    const hasTicketImages =
      this.attachments.listPromptImagesForTriggers(
        ticket.projectId,
        this.collectTicketTriggerIds(ticket),
      ).length > 0;
    const picked = selectDelegateTarget({
      currentProviderId: ticket.providerId,
      currentModelId: ticket.modelId,
      targetTaskType: input.targetTaskType,
      targetActivity: input.targetActivity,
      difficulty: input.difficulty,
      requiredCapabilities: input.requiredCapabilities,
      hasImages: hasTicketImages,
      catalogOverrides: ctx.settings.modelCatalogOverrides,
      capabilityPools: ctx.settings.capabilityPools,
      activityRouting: ctx.settings.activityRouting,
      dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
      modelPool: ctx.settings.modelPool,
      ticketModelTier: ticket.modelTier,
      explicitTargetProviderId: input.targetProviderId,
      explicitTargetModelId: input.targetModelId,
      policy: ctx.settings.modelFallbackPolicy,
      taskRouting: ctx.settings.taskRouting,
      providers: ctx.providers,
      profilesByProvider: ctx.profilesByProvider,
      cooldowns: this.quotaCooldowns,
      usageSummary: ctx.usageSummary,
    });
    if (!picked) {
      throw new Error("未找到符合能力底线且可用的目标 CLI/模型执行下一阶段");
    }

    this.workerStreams.flushActiveTurn(
      ticket.projectId,
      ticket.id,
      input.assignmentId ?? ticket.activeAssignmentId,
      null,
      null,
    );
    const latestSeqRow = this.deps.db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
      )
      .get(ticket.id) as { max_seq: number } | undefined;
    const fromSeq = latestSeqRow?.max_seq ?? 0;

    const inter = recordSchedulingInteraction(this.deps.db, {
      projectId: ticket.projectId,
      ticketId: ticket.id,
      kind: "delegate",
      fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      fromProviderId: ticket.providerId,
      fromModelId: ticket.modelId,
      toProviderId: picked.providerId,
      toModelId: picked.modelId || null,
      fromSeq,
      toSeq: fromSeq,
      reason: "worker_delegate_stage",
      summary: {
        handoffSummary: input.handoffSummary,
        nextStageMandate: input.nextStageMandate,
        targetTaskType: input.targetTaskType ?? null,
      },
    });
    const detailText = `专业分段接棒：${ticket.providerId}${ticket.modelId ? ` / ${ticket.modelId}` : ""} → ${picked.providerId} / ${picked.modelId}（${input.handoffSummary.slice(0, 120)}）`;
    this.workerStreams.recordSystemEvent({
      projectId: ticket.projectId,
      ticketId: ticket.id,
      assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
      subject: "delegate",
      body: detailText,
    });
    recordExecutionEvent(this.deps.db, {
      projectId: ticket.projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticket.id),
      jobId: ticket.id,
      kind: "worker_delegate",
      fromNodeId: `worker:${ticket.id}`,
      toNodeId: `peer:${ticket.id}:${picked.providerId}`,
      actorRole: ticket.roleLabel,
      agentId: picked.providerId,
      modelId: picked.modelId || null,
      effectiveModelLabel: picked.modelId || "默认模型",
      modelTier: picked.modelTier,
      title: `跨 CLI 专业接棒 (${input.targetTaskType ?? "next_stage"})`,
      detailMd: detailText.slice(0, 320),
      status: "queued",
    });

    this.clearWaitingHumanTimer(ticket.id);
    this.activityTracker.clear(ticket.id);
    this.recoveryTracker.clear(ticket.id);
    this.engine.failoverTicket(ticket.id, {
      providerId: picked.providerId,
      modelId: picked.modelId,
      modelEffort: picked.modelEffort ?? null,
      modelTier: picked.modelTier,
      taskType: input.targetTaskType,
      activityId: input.targetActivity,
      taskDifficulty: input.difficulty,
      requiredCapabilities: input.requiredCapabilities,
      dispatchDecision: picked.decision ?? null,
      reason: `stage_delegate:${input.handoffSummary.slice(0, 120)}`,
      isCrossCliHandoff: picked.providerId !== ticket.providerId,
      handoffInteractionId: inter.id,
      retainedReason: "stage_delegate",
      delayMs: 50,
    });
    this.projectTicketState(ticket.id);
    return {
      interactionId: inter.id,
      targetProviderId: picked.providerId,
      targetModelId: picked.modelId,
    };
  }

  /** 制作人手动切换模型/推理档位或 CLI：同 CLI 活跃会话优先无损热切换，其余走工作区交接 */
  async manualHandoffTicket(
    projectId: string,
    ticketId: string,
    rawRequest: ManualHandoffRequest,
  ): Promise<{
    ticket: SchedulingTicket;
    switchMode: ModelSwitchMode | null;
    sessionPreserved: boolean;
  }> {
    const parsed = ManualHandoffRequestSchema.parse(rawRequest);
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new ServiceError(
        `Ticket '${ticketId}' not found in project '${projectId}'`,
        404,
        "JOB_NOT_FOUND",
      );
    }
    if (
      ticket.status === "merged" ||
      ticket.status === "ready_to_merge" ||
      ticket.status === "merging"
    ) {
      throw new ServiceError(
        "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
        409,
        "WORKER_SWITCH_UNAVAILABLE",
      );
    }

    let targetProviderId = parsed.providerId.trim();
    let targetModelId = (parsed.modelId ?? "").trim();
    let targetEffort = (parsed.modelEffort ?? "").trim();
    const noteText = (parsed.note ?? "").trim();
    const currentModelId = (ticket.modelId ?? "").trim();
    const currentEffort = (ticket.modelEffort ?? "").trim();

    if (parsed.mode === "auto") {
      const settings = this.readSettingsSnapshot();
      const hasTicketImages =
        this.attachments.listPromptImagesForTriggers(
          ticket.projectId,
          this.collectTicketTriggerIds(ticket),
        ).length > 0;
      const decision = await this.resolveCapabilityDispatch({
        settings,
        request: {
          activity: ticket.activityId ?? "code_build",
          difficulty: ticket.taskDifficulty ?? "medium",
          ...(ticket.requiredCapabilities && ticket.requiredCapabilities.length > 0
            ? { requiredCapabilities: ticket.requiredCapabilities }
            : {}),
          phase: "initial",
          contextHints: {
            ...(hasTicketImages ? { hasImages: true } : {}),
          },
        },
      });
      if (!decision.resolved || !decision.selected) {
        throw new ServiceError(
          decision.reasonSummary || "当前能力矩阵无可用模型可执行自动交接",
          409,
          "NO_QUALIFIED_MODEL",
        );
      }
      targetProviderId = decision.selected.providerId;
      targetModelId = decision.selected.modelId;
      targetEffort = decision.selected.effort ?? "";
    } else {
      this.assertSelectedModelOrThrow(targetProviderId, targetModelId);
    }

    if (
      targetProviderId === ticket.providerId &&
      targetModelId === currentModelId &&
      targetEffort === currentEffort &&
      !noteText &&
      ticket.endedAt == null &&
      ticket.status !== "stopped" &&
      ticket.status !== "failed"
    ) {
      return {
        ticket,
        switchMode: null,
        sessionPreserved: true,
      };
    }

    const modelChanged = targetModelId !== currentModelId;
    const effortChanged = targetEffort !== currentEffort;
    const canTryHotSwitch =
      targetProviderId === ticket.providerId &&
      !noteText &&
      (ticket.status === "running" || ticket.status === "waiting_human") &&
      Boolean(ticket.activeAssignmentId) &&
      Boolean(this.driver.switchSessionModel);

    if (canTryHotSwitch && ticket.activeAssignmentId) {
      const asg = this.engine.getAssignment(ticket.activeAssignmentId);
      if (asg?.driverSessionId && this.driver.switchSessionModel) {
        const desc = this.driver.getProviderDescriptor?.(targetProviderId) ?? null;
        const profile = resolveProviderFailoverProfile(desc, targetProviderId);
        const allowHotAttempt = modelChanged
          ? resolveModelSwitchMode({
              fromProviderId: ticket.providerId,
              toProviderId: targetProviderId,
              toModelId: targetModelId,
              profile,
            }) === "same_cli_hot_switch"
          : effortChanged;

        if (allowHotAttempt) {
          const hotSwitched = await this.driver
            .switchSessionModel(
              asg.driverSessionId,
              modelChanged ? targetModelId : "",
              targetEffort,
            )
            .catch(() => false);
          if (hotSwitched) {
            this.engine.updateAssignmentModel(
              ticketId,
              asg.id,
              targetModelId,
              ticket.modelTier,
              targetEffort,
            );
            const fromLabel = `${ticket.providerId}${currentModelId ? ` / ${currentModelId}` : ""}${currentEffort ? ` (${currentEffort})` : ""}`;
            const toLabel = `${targetProviderId}${targetModelId ? ` / ${targetModelId}` : ""}${targetEffort ? ` (${targetEffort})` : ""}`;
            const inter = this.recordAndAnnounceWorkerHandoff({
              ticket,
              fromAssignmentId: asg.id,
              fromProviderId: ticket.providerId,
              fromModelId: ticket.modelId,
              toProviderId: targetProviderId,
              toModelId: targetModelId || "default",
              toTier: ticket.modelTier ?? "t2",
              reason: "manual_producer_hot_switch",
              detailText: `同 CLI 会话内无损热切换：${fromLabel} → ${toLabel}`,
            });
            attachTargetAssignmentToInteraction(this.deps.db, inter.id, {
              toAssignmentId: asg.id,
            });
            this.projectTicketState(ticketId);
            return {
              ticket: this.engine.getTicket(ticketId)!,
              switchMode: "same_cli_hot_switch",
              sessionPreserved: true,
            };
          }
        }
      }
    }

    this.workerStreams.flushActiveTurn(
      ticket.projectId,
      ticket.id,
      ticket.activeAssignmentId,
      null,
      null,
    );
    const latestSeqRow = this.deps.db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
      )
      .get(ticket.id) as { max_seq: number } | undefined;
    const fromSeq = latestSeqRow?.max_seq ?? 0;

    const inter = recordSchedulingInteraction(this.deps.db, {
      projectId,
      ticketId,
      kind: "handoff",
      fromAssignmentId: ticket.activeAssignmentId,
      fromProviderId: ticket.providerId,
      fromModelId: ticket.modelId,
      toProviderId: targetProviderId,
      toModelId: targetModelId || null,
      fromSeq,
      toSeq: fromSeq,
      reason: "manual_producer_handoff",
      summary: {
        note: noteText,
        ...(targetEffort ? { modelEffort: targetEffort } : {}),
      },
    });
    const detailText = `制作人手动交接：${ticket.providerId}${currentModelId ? ` / ${currentModelId}` : ""} → ${targetProviderId}${targetModelId ? ` / ${targetModelId}` : ""}${targetEffort ? ` (${targetEffort})` : ""}${noteText ? `（${noteText.slice(0, 120)}）` : ""}`;
    this.workerStreams.recordSystemEvent({
      projectId,
      ticketId,
      assignmentId: ticket.activeAssignmentId,
      subject: "handoff",
      body: detailText,
    });
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_handoff",
      fromNodeId: `worker:${ticketId}`,
      toNodeId: `peer:${ticketId}:${targetProviderId}`,
      actorRole: "制作人",
      agentId: targetProviderId,
      modelId: targetModelId || null,
      effectiveModelLabel: targetModelId || "默认模型",
      modelTier: ticket.modelTier ?? "t2",
      title: `手动切换模型 / CLI：${ticket.title}`,
      detailMd: detailText.slice(0, 320),
      status: "queued",
    });

    this.clearWaitingHumanTimer(ticketId);
    this.activityTracker.clear(ticketId);
    this.recoveryTracker.clear(ticketId);
    const out = this.engine.failoverTicket(ticketId, {
      providerId: targetProviderId,
      modelId: targetModelId,
      modelEffort: targetEffort,
      reason: noteText || "manual_producer_handoff",
      isCrossCliHandoff: targetProviderId !== ticket.providerId,
      handoffInteractionId: inter.id,
      retainedReason: "manual_handoff",
      allowFromTerminal: true,
    });
    this.projectTicketState(ticketId);
    return {
      ticket: out.ticket,
      switchMode:
        targetProviderId !== ticket.providerId
          ? "cross_cli_handoff"
          : "same_cli_restart",
      sessionPreserved: false,
    };
  }

  isDrainingForRestart(): boolean {
    return this.drainingForRestart;
  }

  /**
   * 开关重启排空态（drain mode）：
   * 开启后拒绝启动新的 launch_assignment（延后到 effect_outbox 等待新进程接手），
   * 同时让当前正在运行的 worker/merge 自然收口。
   */
  setDrainingForRestart(draining: boolean): void {
    this.drainingForRestart = draining;
  }

  /** 等待所有 running/merging 任务收口或直至超时，供平滑重启 drain 模式使用 */
  async waitForDrain(options?: {
    timeoutMs?: number;
    pollIntervalMs?: number;
  }): Promise<{
    drained: boolean;
    remainingRunning: number;
    remainingMerging: number;
  }> {
    const timeoutMs = Math.max(50, options?.timeoutMs ?? 30_000);
    const pollIntervalMs = Math.max(20, options?.pollIntervalMs ?? 120);
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const snap = this.getContinuitySnapshot();
      if (snap.runningWorkersCount === 0 && snap.mergingTicketsCount === 0) {
        return { drained: true, remainingRunning: 0, remainingMerging: 0 };
      }
      if (Date.now() >= deadline || this.closed) {
        return {
          drained: false,
          remainingRunning: snap.runningWorkersCount,
          remainingMerging: snap.mergingTicketsCount,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  getContinuitySnapshot(): {
    activeTasksCount: number;
    runningWorkersCount: number;
    queuedTicketsCount: number;
    mergingTicketsCount: number;
    willAutoResume: boolean;
  } {
    if (!this.deps.db.open) {
      return {
        activeTasksCount: 0,
        runningWorkersCount: 0,
        queuedTicketsCount: 0,
        mergingTicketsCount: 0,
        willAutoResume: true,
      };
    }
    const rows = this.deps.db
      .prepare(
        `SELECT status, COUNT(*) AS c
         FROM scheduling_tickets
         WHERE archived_at IS NULL
           AND ended_at IS NULL
           AND status IN ('running', 'queued', 'merging')
         GROUP BY status`,
      )
      .all() as Array<{ status: string; c: number }>;
    let runningWorkersCount = 0;
    let queuedTicketsCount = 0;
    let mergingTicketsCount = 0;
    for (const row of rows) {
      if (row.status === "running") runningWorkersCount = row.c;
      else if (row.status === "queued") queuedTicketsCount = row.c;
      else if (row.status === "merging") mergingTicketsCount = row.c;
    }
    return {
      activeTasksCount:
        runningWorkersCount + queuedTicketsCount + mergingTicketsCount,
      runningWorkersCount,
      queuedTicketsCount,
      mergingTicketsCount,
      willAutoResume: true,
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.effects.markShuttingDown();
    for (const timer of this.waitingHumanTimers.values()) {
      clearTimeout(timer);
    }
    this.waitingHumanTimers.clear();
    this.workerStreams.clearInMemory();
    await this.driver.close();
    await this.effects.stop();
    await this.mcpGateway.stop();
  }

  refreshSlotLimit(): void {
    const snap = this.readSettingsSnapshot();
    this.slots.setMaxSlots(snap.maxConcurrentWorkers);
  }

  getCoordinatorRuntimeStatus(coordKey: string): {
    activeRun: ActiveCoordinatorRunState | null;
    pendingSwitch: PendingCoordinatorSwitch | null;
  } {
    return {
      activeRun: this.activeCoordinatorRuns.get(coordKey) ?? null,
      pendingSwitch: this.pendingCoordinatorSwitches.get(coordKey) ?? null,
    };
  }

  listPendingCoordinatorSwitches(): PendingCoordinatorSwitch[] {
    return Array.from(this.pendingCoordinatorSwitches.values());
  }

  private resolveModeForCoordinator(
    fromProviderId: string,
    toProviderId: string,
    toModelId: string | null,
  ): ModelSwitchMode {
    const desc = this.driver.getProviderDescriptor?.(toProviderId) ?? null;
    const profile = resolveProviderFailoverProfile(desc, toProviderId);
    return resolveModelSwitchMode({
      fromProviderId,
      toProviderId,
      toModelId,
      profile,
    });
  }

  resolveDynamicCoordinatorTarget(coordKey: string = STUDIO_GLOBAL_COORD_KEY): {
    providerId: string;
    modelId: string | null;
    modelEffort: string | null;
  } {
    return this.resolveEffectiveCoordinatorTarget(coordKey);
  }

  async resolveBotTurnModelTarget(input: {
    preferredProviderId: string | null;
    preferredModelId: string | null;
    preferredEffort: string | null;
  }): Promise<
    | {
        ok: true;
        providerId: string;
        modelId: string | null;
        modelEffort: string | null;
        fallbackUsed?: boolean;
        reason?: string;
      }
    | { ok: false; heldReason: string; detail: string }
  > {
    const settings = this.readSettingsSnapshot();
    const prefProv = input.preferredProviderId?.trim() || "";
    const prefModel = input.preferredModelId?.trim() || "";
    const prefEffort = input.preferredEffort?.trim() || "";
    if (settings.dispatchSchemaVersion !== 3) {
      return {
        ok: true,
        providerId: prefProv || settings.dispatcherAgent || "opencode2",
        modelId: prefModel || settings.dispatcherModel || null,
        modelEffort: prefEffort || null,
      };
    }
    const prefInPool =
      Boolean(prefProv) &&
      (prefModel
        ? isModelSelectedInPool(settings.modelPool, prefProv, prefModel)
        : isTargetAllowedByPool(settings.modelPool, prefProv, ""));
    const decision = await this.resolveCapabilityDispatch({
      settings,
      request: {
        requiredTags: ["text", "tool_calling"],
        difficulty: "low",
        allowUpwardTierBorrow: true,
        phase: "initial",
        contextHints: prefInPool
          ? {
              explicitOverride: {
                providerId: prefProv,
                ...(prefModel ? { modelId: prefModel } : {}),
                ...(prefEffort ? { effort: prefEffort } : {}),
              },
            }
          : undefined,
        strictExplicitOverride: false,
      },
    });
    if (!decision.resolved || !decision.selected) {
      return {
        ok: false,
        heldReason: "no_selected_model_available",
        detail: decision.reasonSummary,
      };
    }
    const fallbackUsed =
      (Boolean(prefProv) || Boolean(prefModel)) &&
      (decision.selected.providerId !== prefProv ||
        (prefModel && decision.selected.modelId.toLowerCase() !== prefModel.toLowerCase()));
    return {
      ok: true,
      providerId: decision.selected.providerId,
      modelId: decision.selected.modelId || null,
      modelEffort: decision.selected.effort,
      ...(fallbackUsed
        ? {
            fallbackUsed: true,
            reason: decision.reasonSummary,
          }
        : {}),
    };
  }

  private resolveEffectiveCoordinatorTarget(coordKey: string): {
    providerId: string;
    modelId: string | null;
    modelEffort: string | null;
  } {
    const settings = this.readSettingsSnapshot();
    const row =
      coordKey === STUDIO_GLOBAL_COORD_KEY
        ? (this.deps.db
            .prepare(
              "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
            )
            .get() as
            | { dispatcher_agent: string | null; dispatcher_model: string | null }
            | undefined)
        : (this.deps.db
            .prepare(
              "SELECT dispatcher_agent, dispatcher_model FROM project_dispatch_threads WHERE project_id = ?",
            )
            .get(coordKey) as
            | { dispatcher_agent: string | null; dispatcher_model: string | null }
            | undefined);

    if (settings.dispatchSchemaVersion === 3) {
      const pool = settings.modelPool;
      const ovProv = row?.dispatcher_agent?.trim() || "";
      const ovModel = row?.dispatcher_model?.trim() || "";
      if (ovProv && ovModel && isModelSelectedInPool(pool, ovProv, ovModel)) {
        return { providerId: ovProv, modelId: ovModel, modelEffort: null };
      }
      const pinned = pool.pinnedCoordinator;
      if (
        pinned?.providerId?.trim() &&
        pinned.modelId?.trim() &&
        isModelSelectedInPool(pool, pinned.providerId, pinned.modelId)
      ) {
        return {
          providerId: pinned.providerId.trim(),
          modelId: pinned.modelId.trim(),
          modelEffort: pinned.effort?.trim() || null,
        };
      }
      // Dynamic mode / stale binding: keep healthy warm coordinator session untouched!
      const warm = this.driver.getWarmCoordinatorInfo?.(coordKey);
      if (
        warm &&
        warm.providerId &&
        warm.modelId &&
        isModelSelectedInPool(pool, warm.providerId, warm.modelId)
      ) {
        const prof = resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(warm.providerId) ?? null,
          warm.providerId,
        );
        const warmPoolId = prof.extractPoolId(warm.modelId);
        if (!this.quotaCooldowns.isPoolCooled(warm.providerId, warmPoolId)) {
          return {
            providerId: warm.providerId,
            modelId: warm.modelId,
            modelEffort: warm.modelEffort ?? null,
          };
        }
      }
      const cachedProviders = this.augmentProvidersWithCapabilities(
        this.driver.getCachedProviders?.() ?? this.lastKnownProviders ?? [],
      );
      if (cachedProviders.length > 0 && pool.entries.length > 0) {
        const cooledPoolKeys = new Set<string>();
        for (const p of cachedProviders) {
          const prof = resolveProviderFailoverProfile(
            this.driver.getProviderDescriptor?.(p.id) ?? null,
            p.id,
          );
          for (const m of p.models ?? []) {
            const pid = prof.extractPoolId(m.id);
            if (this.quotaCooldowns.isPoolCooled(p.id, pid)) {
              cooledPoolKeys.add(`${p.id}:${pid}`);
            }
          }
        }
        const dec = resolveModelPoolDispatch(
          {
            requiredTags: ["text", "tool_calling"],
            difficulty: "medium",
            phase: "initial",
          },
          {
            providers: cachedProviders,
            modelPool: pool,
            policy: settings.modelFallbackPolicy,
            cooledPoolKeys,
          },
        );
        if (dec.resolved && dec.selected) {
          return {
            providerId: dec.selected.providerId,
            modelId: dec.selected.modelId || null,
            modelEffort: dec.selected.effort,
          };
        }
      }
      const firstTextEntry = pool.entries.find((e) => e.cells.text !== undefined);
      if (firstTextEntry) {
        return {
          providerId: firstTextEntry.providerId,
          modelId: firstTextEntry.modelId,
          modelEffort: firstTextEntry.defaultEffort ?? null,
        };
      }
      return {
        providerId: settings.dispatcherAgent,
        modelId: null,
        modelEffort: null,
      };
    }

    const hasOverride = Boolean(
      row?.dispatcher_agent?.trim() || row?.dispatcher_model?.trim(),
    );
    return {
      providerId: row?.dispatcher_agent?.trim() || settings.dispatcherAgent,
      modelId: row?.dispatcher_model?.trim() || settings.dispatcherModel || null,
      modelEffort: hasOverride ? null : settings.dispatcherEffort || null,
    };
  }

  private loadRecentCoordinatorMessages(
    scope: "project" | "global",
    projectId: string | null,
    limit = 30,
  ): CoordinatorHandoffMessage[] {
    if (scope === "global") {
      const rows = this.deps.db
        .prepare(
          `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
           FROM studio_dispatch_messages
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(limit) as Array<{
        id: string;
        role: string;
        kind: string;
        content_md: string;
        payload_json: string;
        decision_choice: string | null;
        created_at: number;
      }>;
      return rows.reverse().map((r) => {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(r.payload_json || "{}") as Record<
            string,
            unknown
          >;
        } catch {}
        return {
          id: r.id,
          role: r.role,
          kind: r.kind,
          contentMd: r.content_md,
          payload,
          decisionChoice: r.decision_choice,
          createdAt: r.created_at,
        };
      });
    }
    if (!projectId) return [];
    const rows = this.deps.db
      .prepare(
        `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
         FROM dispatch_messages
         WHERE project_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(projectId, limit) as Array<{
      id: string;
      role: string;
      kind: string;
      content_md: string;
      payload_json: string;
      decision_choice: string | null;
      created_at: number;
    }>;
    return rows.reverse().map((r) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(r.payload_json || "{}") as Record<
          string,
          unknown
        >;
      } catch {}
      return {
        id: r.id,
        role: r.role,
        kind: r.kind,
        contentMd: r.content_md,
        payload,
        decisionChoice: r.decision_choice,
        createdAt: r.created_at,
      };
    });
  }

  private recordCoordinatorHandoffAudit(input: {
    coordKey: string;
    fromProviderId: string;
    fromModelId: string | null;
    toProviderId: string;
    toModelId: string | null;
    mode: ModelSwitchMode;
    reason: string;
    capsuleMessageId?: string | null;
  }): void {
    if (input.coordKey === STUDIO_GLOBAL_COORD_KEY) {
      return;
    }
    const projectId = input.coordKey;
    const fromLabel = `${input.fromProviderId}${input.fromModelId ? ` / ${input.fromModelId}` : ""}`;
    const toLabel = `${input.toProviderId}${input.toModelId ? ` / ${input.toModelId}` : " / 默认模型"}`;
    const modeLabel =
      input.mode === "same_cli_hot_switch"
        ? "同会话热切换"
        : input.mode === "cross_cli_handoff"
          ? "跨 CLI 高保真交接"
          : "会话重建交接";
    try {
      recordSchedulingInteraction(this.deps.db, {
        projectId,
        ticketId: COORDINATOR_INTERACTION_TICKET_ID,
        kind: "handoff",
        fromProviderId: input.fromProviderId,
        fromModelId: input.fromModelId,
        toProviderId: input.toProviderId,
        toModelId: input.toModelId,
        reason: input.reason,
        summary: {
          scope: "coordinator",
          mode: input.mode,
        },
      });
      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: input.capsuleMessageId ?? null,
        jobId: null,
        kind: "coordinator_handoff",
        fromNodeId: "coordinator",
        toNodeId: "coordinator",
        actorRole: "总控",
        agentId: input.toProviderId,
        modelId: input.toModelId,
        effectiveModelLabel: input.toModelId || "默认模型",
        title: `总控${modeLabel}`,
        detailMd: `${fromLabel} -> ${toLabel}（${input.reason}）`,
        status: "done",
      });
    } catch {
      // 审计写入失败不得中断总控主链路
    }
  }

  private broadcastCoordinatorKeyUpdate(coordKey: string): void {
    if (this.closed) return;
    if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([]);
      return;
    }
    this.syncProjectThreadState(coordKey);
    this.deps.onBroadcastDispatchUpdated?.(coordKey);
  }

  private requestCoordinatorModelSwitch(
    coordKey: string,
    input: {
      toProviderId: string;
      toModelId: string | null;
      toModelEffort?: string | null;
      reason: string;
      fallbackFrom?: { providerId: string; modelId: string | null };
    },
  ): PendingCoordinatorSwitch | null {
    const toProviderId = input.toProviderId.trim();
    const toModelId = input.toModelId?.trim() || null;
    const toModelEffort = input.toModelEffort?.trim() || null;
    const activeRun = this.activeCoordinatorRuns.get(coordKey);

    if (activeRun) {
      const activeModelNorm = activeRun.modelId?.trim() || null;
      if (
        activeRun.providerId === toProviderId &&
        activeModelNorm === toModelId &&
        !toModelEffort
      ) {
        this.pendingCoordinatorSwitches.delete(coordKey);
        this.driver.cancelPendingCoordinatorSwitch?.(coordKey);
        this.broadcastCoordinatorKeyUpdate(coordKey);
        return null;
      }
      const fromProviderId = activeRun.providerId;
      const fromModelId = activeModelNorm ?? activeRun.resolvedModelId;
      const mode = this.resolveModeForCoordinator(
        fromProviderId,
        toProviderId,
        toModelId,
      );
      const pending: PendingCoordinatorSwitch = {
        scope: coordKey === STUDIO_GLOBAL_COORD_KEY ? "global" : "project",
        projectId: coordKey === STUDIO_GLOBAL_COORD_KEY ? null : coordKey,
        fromProviderId,
        fromModelId,
        toProviderId,
        toModelId,
        mode,
        reason: input.reason,
        requestedAt: Date.now(),
      };
      this.pendingCoordinatorSwitches.set(coordKey, pending);
      void this.driver
        .requestCoordinatorSwitch?.(coordKey, {
          providerId: toProviderId,
          modelId: toModelId,
          modelEffort: toModelEffort,
          mode,
          reason: input.reason,
        })
        ?.catch(() => undefined);
      this.broadcastCoordinatorKeyUpdate(coordKey);
      return pending;
    }

    const warmInfo = this.driver.getWarmCoordinatorInfo?.(coordKey) ?? null;
    const prev =
      warmInfo ?? this.lastCoordinatorRuntime.get(coordKey) ?? input.fallbackFrom ?? null;
    if (!prev) {
      this.pendingCoordinatorSwitches.delete(coordKey);
      this.driver.cancelPendingCoordinatorSwitch?.(coordKey);
      return null;
    }
    const prevModelNorm = prev.modelId?.trim() || null;
    const prevEffortNorm = warmInfo?.modelEffort?.trim() || null;
    if (
      prev.providerId === toProviderId &&
      prevModelNorm === toModelId &&
      prevEffortNorm === toModelEffort
    ) {
      return null;
    }

    const mode = this.resolveModeForCoordinator(
      prev.providerId,
      toProviderId,
      toModelId,
    );

    if (warmInfo && this.driver.requestCoordinatorSwitch) {
      void this.driver
        .requestCoordinatorSwitch(coordKey, {
          providerId: toProviderId,
          modelId: toModelId,
          modelEffort: toModelEffort,
          mode,
          reason: input.reason,
        })
        .then((res) => {
          if (!res.sessionPreserved && res.mode !== "same_cli_hot_switch") {
            this.pendingCoordinatorHandoffContext.set(coordKey, {
              fromProviderId: prev.providerId,
              fromModelId: prevModelNorm,
              toProviderId,
              toModelId,
              mode: res.mode ?? mode,
              reason: input.reason,
            });
            if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
              this.globalWarmInjectedProjectIds.clear();
            }
          }
        })
        .catch(() => undefined);
    } else if (mode !== "same_cli_hot_switch") {
      if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
        this.globalWarmInjectedProjectIds.clear();
      }
      void this.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
    }

    if (mode !== "same_cli_hot_switch") {
      this.pendingCoordinatorHandoffContext.set(coordKey, {
        fromProviderId: prev.providerId,
        fromModelId: prevModelNorm,
        toProviderId,
        toModelId,
        mode,
        reason: input.reason,
      });
      if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
        this.globalWarmInjectedProjectIds.clear();
      }
    }

    this.lastCoordinatorRuntime.set(coordKey, {
      providerId: toProviderId,
      modelId: toModelId,
    });
    this.recordCoordinatorHandoffAudit({
      coordKey,
      fromProviderId: prev.providerId,
      fromModelId: prevModelNorm,
      toProviderId,
      toModelId,
      mode,
      reason: input.reason,
    });
    return null;
  }

  private async finalizePendingCoordinatorSwitch(
    coordKey: string,
    pending: PendingCoordinatorSwitch,
    capsuleMessageId?: string | null,
  ): Promise<void> {
    let effectiveMode = pending.mode;
    let sessionPreserved =
      effectiveMode === "same_cli_hot_switch" &&
      (this.driver.hasWarmCoordinator?.(
        coordKey,
        pending.toProviderId,
        pending.toModelId,
      ) ??
        false);

    if (effectiveMode === "same_cli_hot_switch" && !sessionPreserved) {
      if (this.driver.requestCoordinatorSwitch) {
        const res = await this.driver
          .requestCoordinatorSwitch(coordKey, {
            providerId: pending.toProviderId,
            modelId: pending.toModelId,
            mode: pending.mode,
            reason: pending.reason,
          })
          .catch(() => ({
            status: "applied" as const,
            mode: "same_cli_restart" as const,
            sessionPreserved: false,
          }));
        effectiveMode = res.mode ?? effectiveMode;
        sessionPreserved = Boolean(
          res.sessionPreserved &&
            (this.driver.hasWarmCoordinator?.(
              coordKey,
              pending.toProviderId,
              pending.toModelId,
            ) ??
              true),
        );
      } else {
        await this.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
        effectiveMode = "same_cli_restart";
        sessionPreserved = false;
      }
    } else if (effectiveMode !== "same_cli_hot_switch") {
      const stillWarmOld =
        this.driver.hasWarmCoordinator?.(
          coordKey,
          pending.fromProviderId,
          pending.fromModelId,
        ) ?? false;
      if (stillWarmOld) {
        await this.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
      }
    }

    if (!sessionPreserved) {
      this.pendingCoordinatorHandoffContext.set(coordKey, {
        fromProviderId: pending.fromProviderId,
        fromModelId: pending.fromModelId,
        toProviderId: pending.toProviderId,
        toModelId: pending.toModelId,
        mode: effectiveMode,
        reason: pending.reason,
      });
      if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
        this.globalWarmInjectedProjectIds.clear();
      }
    }

    this.lastCoordinatorRuntime.set(coordKey, {
      providerId: pending.toProviderId,
      modelId: pending.toModelId,
    });
    this.recordCoordinatorHandoffAudit({
      coordKey,
      fromProviderId: pending.fromProviderId,
      fromModelId: pending.fromModelId,
      toProviderId: pending.toProviderId,
      toModelId: pending.toModelId,
      mode: effectiveMode,
      reason: pending.reason,
      capsuleMessageId,
    });
  }

  onSettingsUpdated(change?: SettingsUpdateSummary): PendingCoordinatorSwitch[] {
    this.refreshSlotLimit();
    if (!change) {
      this.globalWarmInjectedProjectIds.clear();
      void this.driver.invalidateAllCoordinators?.().catch(() => undefined);
      return this.listPendingCoordinatorSwitches();
    }

    const candidateKeys = new Set<string>([
      STUDIO_GLOBAL_COORD_KEY,
      ...this.activeCoordinatorRuns.keys(),
      ...this.lastCoordinatorRuntime.keys(),
      ...(this.driver.listWarmCoordinatorKeys?.() ?? []),
    ]);

    if (change.coordinatorTargetChanged) {
      for (const key of candidateKeys) {
        const target = this.resolveEffectiveCoordinatorTarget(key);
        this.requestCoordinatorModelSwitch(key, {
          toProviderId: target.providerId,
          toModelId: target.modelId,
          toModelEffort: target.modelEffort,
          reason: "studio_settings_updated",
        });
      }
    } else if (change.outputLanguageChanged) {
      this.globalWarmInjectedProjectIds.clear();
      void this.driver.invalidateAllCoordinators?.().catch(() => undefined);
    }
    return this.listPendingCoordinatorSwitches();
  }

  onProjectThreadSettingsUpdated(
    projectId: string,
    change: {
      previousCoordinator: { providerId: string; modelId: string | null };
      nextCoordinator: { providerId: string; modelId: string | null };
    },
  ): PendingCoordinatorSwitch | null {
    const prevModel = change.previousCoordinator.modelId?.trim() || null;
    const nextModel = change.nextCoordinator.modelId?.trim() || null;
    if (
      change.previousCoordinator.providerId.trim() ===
        change.nextCoordinator.providerId.trim() &&
      prevModel === nextModel &&
      !this.pendingCoordinatorSwitches.has(projectId)
    ) {
      return null;
    }
    return this.requestCoordinatorModelSwitch(projectId, {
      toProviderId: change.nextCoordinator.providerId,
      toModelId: nextModel,
      reason: "thread_settings_updated",
      fallbackFrom: {
        providerId: change.previousCoordinator.providerId,
        modelId: prevModel,
      },
    });
  }

  async listProviders(forceRefresh = false): Promise<{
    driverName: string;
    providers: DiscoveredProviderInfo[];
  }> {
    const providers = await this.driver.listProviders(forceRefresh);
    this.lastKnownProviders = providers;
    return { driverName: this.driver.driverName, providers };
  }

  async getRuntimeStatus(forceRefresh = false): Promise<RuntimeStatus> {
    const health = await this.driver.checkHealth(forceRefresh);
    return {
      available: true,
      appRunning: true,
      reachable: health.reachable,
      driverName: health.driverName,
      runtimeId: `self-hosted-${health.driverName}`,
      appVersion:
        health.providers.find((p) => p.available && p.version)?.version ??
        "1.0.0",
      hosts: [
        {
          id: "local",
          name: "本机自研 ACP",
          kind: "local",
          platform: process.platform,
        },
      ],
      agents: health.providers.map((p, idx) => ({
        id: p.id,
        name: p.displayName,
        default: idx === 0,
      })),
      providers: health.providers,
      error: health.error ?? null,
    };
  }

  listProjectTicketsAndMerges(projectId: string): {
    tickets: SchedulingTicket[];
    mergeQueue: MergeQueueItem[];
  } {
    this.deps.projectService.requireProjectById(projectId);
    return {
      tickets: this.engine.listTickets(projectId).map((t) => ({
        ...t,
        dependencyProgress: this.engine.getTicketDependencyProgress(t.id),
        liveActivity: this.activityTracker.get(t.id),
        recovery: this.recoveryTracker.get(t.id),
      })),
      mergeQueue: this.mergeQueue.listProjectQueue(projectId),
    };
  }

  updateTicketDependencies(
    projectId: string,
    ticketId: string,
    patch: UpdateTicketDependenciesRequest,
  ): SchedulingTicket {
    const existing = this.engine.getTicket(ticketId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(
        `Ticket '${ticketId}' not found in project '${projectId}'`,
        404,
        "TICKET_NOT_FOUND",
      );
    }
    try {
      const { ticket } = this.engine.updateTicketDependencies(ticketId, patch);
      this.projectTicketState(ticketId);
      this.effects.kick();
      return ticket;
    } catch (err) {
      throw new ServiceError(
        err instanceof Error ? err.message : String(err),
        400,
        "INVALID_DEPENDENCY_UPDATE",
      );
    }
  }

  forceReleaseTicketDependencies(
    projectId: string,
    ticketId: string,
    opts?: ForceReleaseDependenciesRequest,
  ): SchedulingTicket {
    const existing = this.engine.getTicket(ticketId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(
        `Ticket '${ticketId}' not found in project '${projectId}'`,
        404,
        "TICKET_NOT_FOUND",
      );
    }
    const { ticket } = this.engine.forceReleaseDependencies(ticketId, {
      skipTicketIds: opts?.skipTicketIds,
      detachBarrier: opts?.detachBarrier ?? true,
    });
    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId,
      reason: opts?.reason?.trim() || "制作人已强制放行前置依赖",
    });
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "decision_resolved",
      fromNodeId: "user",
      toNodeId: `worker:${ticketId}`,
      actorRole: "创作者",
      agentId: "human",
      effectiveModelLabel: "强制放行",
      title: `强制放行前置依赖：${ticket.title}`,
      detailMd: opts?.reason?.trim() || "已跳过剩余阻塞前置并释放进入排队",
      status: "done",
    });
    this.projectTicketState(ticketId);
    this.effects.kick();
    return ticket;
  }

  async approveTicketMerge(
    projectId: string,
    ticketId: string,
    options?: { producerGuidance?: string | null; forceEscalated?: boolean },
  ): Promise<MergeQueueItem> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
    }
    const project = this.deps.projectService.requireProjectById(projectId);
    const projectRoot = this.resolveProjectRoot(projectId);
    if (!projectRoot) {
      throw new Error(`Project '${projectId}' has no local workspace path`);
    }
    if (
      ticket.workspaceMode === "serial_shared" &&
      !ticket.branchName &&
      !this.mergeQueue.getItem(ticketId)
    ) {
      this.completeSerialSharedMerge(projectId, ticket);
      const settings = this.readSettingsSnapshot();
      const now = Date.now();
      return {
        id: `mq-serial-${ticketId}`,
        projectId,
        ticketId,
        status: "merged",
        tier: "L0",
        mergeStrategy: settings.mergeStrategy,
        requireApproval: false,
        conflictingFiles: [],
        gateReport: null,
        integratorAttempts: 0,
        mergedCommitSha: null,
        lastError: null,
        createdAt: ticket.createdAt,
        updatedAt: now,
        mergedAt: now,
      };
    }
    this.lastIntegratorTargetByTicket.delete(ticketId);
    let item: MergeQueueItem;
    try {
      item = await this.mergeQueue.approveMerge(ticketId, {
        projectRoot,
        engineType: project.engineType,
        runIntegrator: (ctx) => this.runIntegratorSession(projectId, ctx),
        isMainWorkspaceBusy: () => this.serialSharedLeases.has(projectId),
        producerGuidance: options?.producerGuidance ?? null,
        forceEscalated: options?.forceEscalated ?? false,
        onMergeStageChange: this.createMergeStageObserver(projectId, ticketId),
      });
    } catch (err) {
      if (err instanceof EffectLaterError) {
        this.engine.markTicketReadyToMerge(ticketId);
        this.effects.enqueue(
          "merge_ticket",
          ticketId,
          { projectId, ticketId },
          { delayMs: err.delayMs },
        );
        this.projectTicketState(ticketId);
        const queuedItem = this.mergeQueue.getItem(ticketId);
        if (queuedItem) {
          return queuedItem;
        }
        throw err;
      }
      throw err;
    }
    this.finalizeMergeOutcome(projectId, ticketId, item);
    if (item.status === "merged") {
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        reason: "工单已合入主干",
      });
      reconcileGlobalDecisionCards(this.deps.db);
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }
    this.effects.kick();
    return item;
  }

  private readonly lastExternalMergeCheckAt = new Map<string, number>();
  private readonly externalMergeCheckInFlight = new Set<string>();

  /** 核销单条已在外部合入主干的工单，自动作废拍板卡并唤醒下游依赖 */
  async reconcileExternalMergedTicket(
    projectId: string,
    ticketId: string,
    options?: { forceManualConfirm?: boolean },
  ): Promise<{
    reconciled: boolean;
    method: "ancestor" | "patch_equivalent" | "commit_log_match" | "manual_confirm" | null;
    commitSha: string | null;
    mergeItem: MergeQueueItem | null;
  }> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
    }
    const projectRoot = this.resolveProjectRoot(projectId);
    if (!projectRoot) {
      throw new Error(`Project '${projectId}' has no bound workspace root`);
    }
    const res = await this.mergeQueue.reconcileExternalMerge(ticketId, {
      projectRoot,
      forceManualConfirm: options?.forceManualConfirm ?? false,
    });
    if (res.reconciled) {
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        reason:
          res.method === "manual_confirm"
            ? "制作人已确认该分支在外部合入主干"
            : "已自动检测到该分支在外部合入主干",
      });
      reconcileGlobalDecisionCards(this.deps.db);
      this.projectTicketState(ticketId);
      this.wakeDependentTickets(ticketId, projectId);
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
      this.effects.kick();
    }
    return {
      reconciled: res.reconciled,
      method: res.method,
      commitSha: res.commitSha,
      mergeItem: res.item,
    };
  }

  /** 扫描项目下处于 merge_blocked / ready_to_merge 的工单，自动收敛已在外部合入主干的分支与决策卡 */
  async reconcileProjectExternalMerges(projectId: string): Promise<string[]> {
    const projectRoot = this.resolveProjectRoot(projectId);
    if (!projectRoot || !fs.existsSync(projectRoot)) {
      return [];
    }
    const candidates = this.engine
      .listTickets(projectId)
      .filter(
        (t) =>
          t.archivedAt === null &&
          t.workspaceMode === "isolated_worktree" &&
          (t.status === "merge_blocked" || t.status === "ready_to_merge"),
      );
    if (candidates.length === 0) {
      return [];
    }
    const reconciledIds: string[] = [];
    for (const ticket of candidates) {
      try {
        const res = await this.reconcileExternalMergedTicket(projectId, ticket.id, {
          forceManualConfirm: false,
        });
        if (res.reconciled) {
          reconciledIds.push(ticket.id);
        }
      } catch {
        // Non-fatal individual git inspection error
      }
    }
    return reconciledIds;
  }

  /** 节流触发后台外部合入扫描（仅当项目存在 merge_blocked / ready_to_merge 工单时异步执行） */
  scheduleProjectExternalMergeReconcile(projectId: string, minIntervalMs = 10_000): void {
    if (this.closed || this.externalMergeCheckInFlight.has(projectId)) {
      return;
    }
    const now = Date.now();
    const last = this.lastExternalMergeCheckAt.get(projectId) ?? 0;
    if (now - last < minIntervalMs) {
      return;
    }
    const hasCandidate = this.engine
      .listTickets(projectId)
      .some(
        (t) =>
          t.archivedAt === null &&
          t.workspaceMode === "isolated_worktree" &&
          (t.status === "merge_blocked" || t.status === "ready_to_merge"),
      );
    if (!hasCandidate) {
      return;
    }
    this.lastExternalMergeCheckAt.set(projectId, now);
    this.externalMergeCheckInFlight.add(projectId);
    void this.reconcileProjectExternalMerges(projectId)
      .catch(() => undefined)
      .finally(() => {
        this.externalMergeCheckInFlight.delete(projectId);
      });
  }

  async discardTicketMerge(
    projectId: string,
    ticketId: string,
  ): Promise<MergeQueueItem | null> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || ticket.projectId !== projectId) {
      throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
    }
    const projectRoot = this.resolveProjectRoot(projectId);
    if (
      !projectRoot ||
      (ticket.workspaceMode === "serial_shared" &&
        !ticket.branchName &&
        !this.mergeQueue.getItem(ticketId))
    ) {
      this.engine.stopTicket(ticketId, "discarded_by_user");
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        reason: "制作人已废弃该待合入变更",
      });
      this.projectTicketState(ticketId);
      return this.mergeQueue.getItem(ticketId);
    }
    const item = await this.mergeQueue.discardMerge(ticketId, { projectRoot });
    this.projectTicketState(ticketId);
    this.effects.kick();
    return item;
  }

  async retryTicket(projectId: string, ticketId: string): Promise<SchedulingTicket> {
    const existing = this.engine.getTicket(ticketId);
    if (!existing || existing.projectId !== projectId) {
      throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
    }
    this.clearWaitingHumanTimer(ticketId);
    this.recoveryTracker.clear(ticketId);
    const updated = this.engine.retryTicket(ticketId);
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_retry",
      fromNodeId: "user",
      toNodeId: `worker:${ticketId}`,
      actorRole: "创作者",
      agentId: updated.providerId,
      modelId: updated.modelId,
      effectiveModelLabel: updated.modelId || "默认模型",
      title: `重排工单：${updated.title}`,
      detailMd: "手动或命令触发重试",
      status: "queued",
    });
    this.projectTicketState(ticketId);
    this.wakeDependentTickets(ticketId, projectId);
    return updated;
  }

  async stopTicket(projectId: string, ticketId: string): Promise<SchedulingTicket> {
    const existing = this.engine.getTicket(ticketId);
    if (!existing || existing.projectId !== projectId) {
      throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
    }
    this.clearWaitingHumanTimer(ticketId);
    this.recoveryTracker.clear(ticketId);
    this.concurrentReadOnlyTickets.delete(ticketId);
    this.releaseSerialSharedLease(projectId, ticketId);
    const updated = this.engine.stopTicket(ticketId, "stopped_by_user");
    this.mergeQueue.discardPendingForStoppedTicket(ticketId);
    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId,
      reason: "工单已被制作人终止",
    });
    reconcileGlobalDecisionCards(this.deps.db);
    this.workerStreams.flushActiveTurn(
      projectId,
      ticketId,
      existing.activeAssignmentId,
      null,
      null,
      { settleRunningToolsAs: "failed" },
    );
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_stopped",
      fromNodeId: "user",
      toNodeId: `worker:${ticketId}`,
      actorRole: existing.roleLabel,
      agentId: existing.providerId,
      modelId: existing.modelId,
      effectiveModelLabel: existing.modelId || "默认模型",
      title: `终止工单：${existing.title}`,
      detailMd: "由制作人终止（保留 Worktree）",
      status: "stopped",
    });
    this.activityTracker.clear(ticketId);
    this.projectTicketState(ticketId);
    return updated;
  }

  async archiveOrDeleteWorkerJob(
    projectId: string,
    jobId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ): Promise<{
    mode: "archive" | "permanent";
    archivedAt: number | null;
    alreadyArchived: boolean;
  }> {
    const mode = options?.mode ?? "archive";
    const reason = options?.reason?.trim() || null;
    const ticket = this.engine.getTicket(jobId);
    const ticketMatches = ticket && ticket.projectId === projectId;
    const jobRow = this.deps.db
      .prepare(
        "SELECT id, status, archived_at FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
      )
      .get(jobId, projectId) as
      | { id: string; status: string; archived_at: number | null }
      | undefined;

    if (!ticketMatches && !jobRow) {
      throw new Error(`Worker job '${jobId}' not found in project '${projectId}'`);
    }

    const existingArchivedAt =
      (ticketMatches ? ticket.archivedAt : null) ?? jobRow?.archived_at ?? null;
    const now = Date.now();
    if (mode === "permanent") {
      const deletedGlobalCapsuleId = ticketMatches
        ? ticket?.globalCapsuleMessageId ?? null
        : null;
      if (ticketMatches) {
        this.engine.deleteTicketPermanently(jobId);
      }
      this.deps.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input', 'merge_ticket')`,
        )
        .run(jobId);
      this.activityTracker.clear(jobId);
      this.deps.db
        .prepare("DELETE FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
        .run(jobId, projectId);
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId: jobId,
        reason: "关联工单已删除",
      });
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      if (deletedGlobalCapsuleId) {
        refreshGlobalCapsuleMessage(
          this.deps.db,
          this.engine,
          this.activityTracker,
          this.recoveryTracker,
          this.buildProjectNameMap(),
          deletedGlobalCapsuleId,
        );
        this.syncGlobalThreadState();
        this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
      }
      return { mode: "permanent", archivedAt: null, alreadyArchived: false };
    }

    let persistedArchivedAt = existingArchivedAt ?? now;
    if (ticketMatches) {
      const archivedTicket = this.engine.archiveTicket(jobId, reason ?? undefined);
      persistedArchivedAt = archivedTicket.archivedAt ?? persistedArchivedAt;
      this.deps.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input', 'merge_ticket')`,
        )
        .run(jobId);
      this.activityTracker.clear(jobId);
      this.syncTicketProjection(jobId);
    }

    this.deps.db
      .prepare(
        `UPDATE orca_worker_jobs
         SET status = CASE WHEN status IN ('starting', 'running') THEN 'stopped' ELSE status END,
             archived_at = COALESCE(archived_at, ?),
             archived_reason = COALESCE(?, archived_reason),
             updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(persistedArchivedAt, reason, now, jobId, projectId);

    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId: jobId,
      reason: "关联工单已归档",
    });
    this.syncProjectThreadState(projectId);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    if (ticketMatches && (ticket?.originScope === "studio_global" || ticket?.globalCapsuleMessageId)) {
      if (ticket.globalCapsuleMessageId) {
        refreshGlobalCapsuleMessage(
          this.deps.db,
          this.engine,
          this.activityTracker,
          this.recoveryTracker,
          this.buildProjectNameMap(),
          ticket.globalCapsuleMessageId,
        );
      }
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }
    return {
      mode: "archive",
      archivedAt: persistedArchivedAt,
      alreadyArchived: existingArchivedAt !== null,
    };
  }

  async restoreWorkerJob(projectId: string, jobId: string): Promise<boolean> {
    const ticket = this.engine.getTicket(jobId);
    const ticketMatches = ticket && ticket.projectId === projectId;
    const jobRow = this.deps.db
      .prepare(
        "SELECT id FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
      )
      .get(jobId, projectId) as { id: string } | undefined;

    if (!ticketMatches && !jobRow) {
      throw new Error(`Worker job '${jobId}' not found in project '${projectId}'`);
    }

    const now = Date.now();
    if (ticketMatches) {
      this.engine.restoreTicket(jobId);
      this.syncTicketProjection(jobId);
    }

    this.deps.db
      .prepare(
        `UPDATE orca_worker_jobs
         SET archived_at = NULL, archived_reason = NULL, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(now, jobId, projectId);

    this.syncProjectThreadState(projectId);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    if (ticketMatches && (ticket?.originScope === "studio_global" || ticket?.globalCapsuleMessageId)) {
      if (ticket.globalCapsuleMessageId) {
        refreshGlobalCapsuleMessage(
          this.deps.db,
          this.engine,
          this.activityTracker,
          this.recoveryTracker,
          this.buildProjectNameMap(),
          ticket.globalCapsuleMessageId,
        );
      }
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }
    return true;
  }

  getWorkerLiveActivity(ticketId: string): WorkerLiveActivity | null {
    return this.activityTracker.get(ticketId);
  }

  getWorkerSendCapability(ticket: SchedulingTicket | null): {
    canSendMessage: boolean;
    cannotSendReason: string | null;
  } {
    if (!ticket) {
      return {
        canSendMessage: false,
        cannotSendReason: "未找到对应的 Worker 工单",
      };
    }
    if (ticket.archivedAt != null) {
      return {
        canSendMessage: false,
        cannotSendReason: "该任务已归档，恢复后可重新启动会话",
      };
    }
    if (ticket.status === "merged") {
      return {
        canSendMessage: false,
        cannotSendReason: "该 Worker 已完成交付并合入主干，当前为只读对话回看",
      };
    }
    if (ticket.status === "stopped") {
      return {
        canSendMessage: false,
        cannotSendReason: "该 Worker 会话已停止，如需继续微调请先续跑或重派",
      };
    }
    if (ticket.status === "failed" || ticket.status === "blocked") {
      return {
        canSendMessage: false,
        cannotSendReason: "该 Worker 已受阻退出，请先点击增量续跑后继续发送会话",
      };
    }
    return { canSendMessage: true, cannotSendReason: null };
  }

  getWorkerSessionSummaries(ticketId: string): WorkerSessionSummary[] {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) return [];
    const assignments = this.engine.listAssignments(ticketId);
    const liveActivity = this.activityTracker.get(ticketId);
    const sendCap = this.getWorkerSendCapability(ticket);
    const isTicketActive =
      ticket.archivedAt == null &&
      ticket.endedAt == null &&
      [
        "queued",
        "running",
        "waiting_human",
        "ready_to_merge",
        "merging",
        "merge_blocked",
      ].includes(ticket.status);

    return assignments
      .map((asg): WorkerSessionSummary => {
        const isCurrentActive =
          isTicketActive &&
          (ticket.activeAssignmentId === asg.id ||
            asg.status === "running" ||
            asg.status === "pending");
        return {
          assignmentId: asg.id,
          ticketId: ticket.id,
          attemptNo: asg.attemptNo,
          role: asg.role,
          roleLabel: asg.role === "integrator" ? "合并集成" : ticket.roleLabel,
          taskTitle: ticket.title,
          providerId: asg.providerId,
          modelId: asg.modelId,
          modelEffort: asg.modelEffort ?? ticket.modelEffort ?? null,
          effectiveModelLabel: asg.modelId?.trim() || "默认模型",
          driverSessionId: asg.driverSessionId,
          status: asg.status,
          ticketStatus: ticket.status,
          isActive: isCurrentActive,
          canSendMessage: isCurrentActive && sendCap.canSendMessage,
          liveActivity: isCurrentActive ? liveActivity : null,
          worktreeMode: ticket.worktreePath
            ? `path:${ticket.worktreePath}`
            : ticket.workspaceMode,
          branchName: ticket.branchName,
          lastError: asg.lastError ?? ticket.retainedReason ?? null,
          startedAt: asg.startedAt,
          endedAt: asg.endedAt,
          createdAt: asg.createdAt,
        };
      })
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return b.attemptNo - a.attemptNo;
      });
  }

  private ensureInputsRecordedInStream(
    projectId: string,
    ticketId: string,
    assignmentId: string | null,
    inputs: readonly SchedulingInput[],
  ): void {
    if (inputs.length === 0) return;
    const existsStmt = this.deps.db.prepare(
      `SELECT 1 FROM worker_stream_entries
       WHERE ticket_id = ? AND trigger_id = ? LIMIT 1`,
    );
    for (const inp of inputs) {
      const found = existsStmt.get(ticketId, inp.triggerId);
      if (found) continue;
      if (inp.fromHuman) {
        this.workerStreams.recordUserMessage({
          projectId,
          ticketId,
          assignmentId,
          subject: inp.kind,
          body: inp.text,
          triggerId: inp.triggerId,
          deliveryStatus: inp.deliveredAt ? "delivered" : "queued",
          createdAt: inp.createdAt,
        });
      } else {
        this.workerStreams.recordSystemEvent({
          projectId,
          ticketId,
          assignmentId,
          subject: inp.kind,
          body: inp.text,
          createdAt: inp.createdAt,
        });
      }
    }
  }

  private resolveQuotesFromTrigger(
    scope: "project" | "global",
    triggerId: string,
    payloadQuotes?: ChatQuote[],
  ): ChatQuote[] {
    if (Array.isArray(payloadQuotes) && payloadQuotes.length > 0) {
      const normalized = extractChatQuotesFromPayload({ quotes: payloadQuotes });
      if (normalized.length > 0) {
        return normalized;
      }
    }
    const table =
      scope === "global" ? "studio_dispatch_messages" : "dispatch_messages";
    const row = this.deps.db
      .prepare(`SELECT payload_json FROM ${table} WHERE id = ?`)
      .get(triggerId) as { payload_json?: string } | undefined;
    if (!row?.payload_json) {
      return [];
    }
    return extractChatQuotesFromPayload(parseJsonObjectSafe(row.payload_json));
  }

  async sendWorkerDirectMessage(
    projectId: string,
    ticketId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<{ ticket: SchedulingTicket; entry: WorkerStreamEntry }> {
    const existing = this.engine.getTicket(ticketId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(
        `Ticket '${ticketId}' not found in project '${projectId}'`,
        404,
        "JOB_NOT_FOUND",
      );
    }
    const sendCap = this.getWorkerSendCapability(existing);
    if (!sendCap.canSendMessage) {
      throw new ServiceError(
        sendCap.cannotSendReason || "该 Worker 会话已结束，无法继续发送消息",
        409,
        "WORKER_SESSION_ENDED",
      );
    }
    const cleanMessage = message.trim();
    const validQuotes = extractChatQuotesFromPayload({ quotes });
    const resolvedAttachments = this.attachments.resolveAttachmentsForSend(
      projectId,
      attachmentIds,
    );
    if (
      !hasSendableChatQuoteContent(cleanMessage, validQuotes) &&
      resolvedAttachments.length === 0
    ) {
      throw new ServiceError(
        "请输入消息内容、附带图片或至少保留一条带批注的引用",
        400,
        "VALIDATION_ERROR",
      );
    }
    const triggerId = `steer-${crypto.randomUUID().slice(0, 8)}`;
    if (resolvedAttachments.length > 0) {
      this.attachments.bindAttachmentsToWorkerTrigger(
        projectId,
        triggerId,
        resolvedAttachments.map((a) => a.id),
      );
    }
    const entry = this.workerStreams.recordUserMessage({
      projectId,
      ticketId,
      assignmentId: existing.activeAssignmentId,
      subject: "human_reply",
      body: cleanMessage,
      triggerId,
      deliveryStatus: "queued",
      ...(validQuotes.length > 0 ? { quotes: validQuotes } : {}),
      ...(resolvedAttachments.length > 0
        ? { attachments: resolvedAttachments }
        : {}),
    });

    const attachmentSummary = formatDispatchAttachmentSummary(resolvedAttachments);
    const composedText = composeWorkerDirectMessageWithQuotes(
      cleanMessage,
      validQuotes,
    );
    const deliveredText = composedText || attachmentSummary;
    const wasMergeBlocked = existing.status === "merge_blocked";
    const updated = this.engine.deliverHumanReply(
      ticketId,
      triggerId,
      deliveredText,
    );

    if (wasMergeBlocked) {
      this.lastIntegratorTargetByTicket.delete(ticketId);
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        reason: "制作人已在子会话发送冲突解决指令，工单已重新唤醒",
      });
      reconcileGlobalDecisionCards(this.deps.db);
      this.syncProjectThreadState(projectId);
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }

    if (!wasMergeBlocked && interrupt && existing.activeAssignmentId) {
      const asg = this.engine.getAssignment(existing.activeAssignmentId);
      if (asg?.driverSessionId) {
        this.interruptedForSteerTickets.add(ticketId);
        await this.driver.cancelTurn(asg.driverSessionId).catch(() => undefined);
      }
    }
    this.effects.kick();
    const detailPreview =
      deriveEffectiveTextWithQuotes(cleanMessage, validQuotes) ||
      attachmentSummary;
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_steer",
      fromNodeId: "user",
      toNodeId: `worker:${ticketId}`,
      actorRole: "创作者",
      agentId: "human",
      effectiveModelLabel: "人工纠偏",
      title: "直接会话微调",
      detailMd: detailPreview.slice(0, 320),
      status: "done",
    });
    this.projectTicketState(ticketId);
    return { ticket: updated, entry };
  }

  async steerTicket(
    projectId: string,
    ticketId: string,
    message: string,
    interrupt = false,
  ): Promise<SchedulingTicket> {
    const res = await this.sendWorkerDirectMessage(
      projectId,
      ticketId,
      message,
      interrupt,
    );
    return res.ticket;
  }

  sendUserMessage(
    projectId: string,
    text: string,
    attachmentIds: string[] = [],
    options?: {
      mode?: ChatInteractionMode;
      forceCoordinator?: boolean;
      extraPayload?: Record<string, unknown>;
      quotes?: ChatQuote[];
      author?: OrgMessageAuthor;
    },
  ): {
    userMessage: {
      id: string;
      projectId: string;
      role: "user";
      kind: "text";
      contentMd: string;
      payload: Record<string, unknown>;
      status: "sent";
      decisionChoice: null;
      createdAt: number;
      resolvedAt: null;
    };
    thread: Record<string, unknown>;
    receipt: DispatchMessageReceipt;
  } {
    const cleanText = text.trim();
    const quotes = extractChatQuotesFromPayload({ quotes: options?.quotes });
    const project = this.deps.projectService.requireProjectById(projectId);
    const resolvedAttachments = this.attachments.resolveAttachmentsForSend(
      projectId,
      attachmentIds,
    );
    if (
      !hasSendableChatQuoteContent(cleanText, quotes) &&
      resolvedAttachments.length === 0
    ) {
      throw new ServiceError(
        "请输入消息内容或至少附带一张图片",
        400,
        "VALIDATION_ERROR",
      );
    }
    this.ensureThreadRow(projectId);
    const settings = this.readSettingsSnapshot();
    const activeExplorePlan = this.harness.getActivePlanForProject(projectId);
    const laneText = deriveEffectiveTextWithQuotes(cleanText, quotes);
    const rawClassification = classifyIntentLane({
      text: laneText,
      mode: options?.mode,
      trustLevel: settings.trustLevel,
      hasImages: resolvedAttachments.length > 0,
      engineType: project.engineType,
      hasActiveExplorePlan: Boolean(activeExplorePlan),
    });
    const classification = options?.forceCoordinator
      ? {
          ...rawClassification,
          shouldEnterExplore: false,
          requiresVisualAnchorFirst: false,
          lane: rawClassification.shouldEnterExplore
            ? ("L2_optimistic" as IntentLane)
            : rawClassification.lane,
          reason: "由报告批注一键转任务直达项目总控",
        }
      : rawClassification;
    const standingRuleProposal = laneText
      ? detectStandingWorkflowRuleIntent(laneText)
      : null;

    const now = Date.now();
    const userMsgId = newId("msg");
    this.triggerIntentCache.set(userMsgId, {
      lane: classification.lane,
      classification,
      text: laneText,
      standingRuleProposal,
    });
    if (this.triggerIntentCache.size > 500) {
      const oldestKey = this.triggerIntentCache.keys().next().value;
      if (oldestKey) this.triggerIntentCache.delete(oldestKey);
    }

    const boundAttachments = resolvedAttachments.map((att) => ({
      ...att,
      messageId: userMsgId,
    }));
    const payloadObj: Record<string, unknown> = {
      ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
      ...(quotes.length > 0 ? { quotes } : {}),
      intentLane: classification.lane,
      ...(options?.mode ? { interactionMode: options.mode } : {}),
      ...(standingRuleProposal ? { standingRuleProposal } : {}),
      ...(options?.extraPayload ?? {}),
    };
    const payloadJson = JSON.stringify(payloadObj);

    const authorUserId = options?.author?.userId ?? null;
    const authorMemberId = options?.author?.memberId ?? null;
    this.deps.db.transaction(() => {
      this.deps.db
        .prepare(
          `INSERT INTO dispatch_messages (
             id, project_id, role, kind, content_md, payload_json, status,
             author_user_id, author_member_id, created_at
           )
           VALUES (?, ?, 'user', 'text', ?, ?, 'sent', ?, ?, ?)`,
        )
        .run(
          userMsgId,
          projectId,
          cleanText,
          payloadJson,
          authorUserId,
          authorMemberId,
          now,
        );
      if (boundAttachments.length > 0) {
        this.attachments.bindAttachmentsToMessage(
          projectId,
          userMsgId,
          boundAttachments.map((a) => a.id),
        );
      }
    })();

    const attachmentSummary = formatDispatchAttachmentSummary(boundAttachments);
    const effectiveSummaryText =
      laneText || attachmentSummary || "发送了图片附件";

    const isReportReviewConversion = Boolean(
      options?.extraPayload &&
        "reportReviewConversion" in options.extraPayload &&
        options.extraPayload.reportReviewConversion,
    );
    recordExecutionEvent(this.deps.db, {
      projectId,
      kind: "user_request",
      fromNodeId: "user",
      toNodeId: "coordinator",
      actorRole: "创作者",
      agentId: "human",
      effectiveModelLabel: "人类指令",
      title: isReportReviewConversion ? "报告批注转任务" : "发起研发目标",
      detailMd: effectiveSummaryText.slice(0, 400),
      status: "done",
      createdAt: now,
    });

    const fast =
      options?.forceCoordinator || quotes.length > 0
        ? ({ handled: false } as const)
        : this.engine.tryDeterministicFastRoute(
            projectId,
            cleanText || attachmentSummary,
            userMsgId,
          );

    const routeTarget: DispatchMessageReceipt["routeTarget"] = fast.handled
      ? "fast_command"
      : classification.shouldEnterExplore
        ? "explore"
        : "coordinator";

    if (fast.handled) {
      if (fast.ticketIds) {
        for (const tid of fast.ticketIds) {
          this.syncTicketProjection(tid);
        }
      }
      if (fast.summary) {
        this.insertDispatchMessage(projectId, {
          role: "dispatcher",
          kind: "text",
          contentMd: fast.summary,
          status: "sent",
          payload: { fastPath: true, action: fast.action },
        });
      }
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
    } else if (classification.shouldEnterExplore) {
      const nextGoal = effectiveSummaryText.replace(/\s+/g, " ").trim().slice(0, 180);
      const editableActivePlan =
        activeExplorePlan && !isExplorePlanConverted(activeExplorePlan)
          ? activeExplorePlan
          : null;
      const draftPlan = editableActivePlan
        ? this.harness.createOrUpdatePlan({
            id: editableActivePlan.id,
            projectId,
            lane: classification.lane,
            title: editableActivePlan.title,
            revising: true,
          })
        : this.harness.createOrUpdatePlan({
            projectId,
            lane: classification.lane,
            status: "exploring",
            title: nextGoal.slice(0, 60) || "创意报告草案",
            summary: nextGoal,
            proposalMd: "",
            revising: true,
          });
      this.activeExplorePlanIdsByProject.set(projectId, draftPlan.id);
      this.upsertCreativeReportAnchorMessage(projectId, draftPlan, { revising: true });

      this.deps.db.transaction(() => {
        this.deps.db
          .prepare(
            `UPDATE project_dispatch_threads
             SET status = 'planning',
                 active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
                 latest_digest = ?,
                 last_error = NULL,
                 updated_at = ?
             WHERE project_id = ?`,
          )
          .run(nextGoal, nextGoal, "正在创意报告中梳理构想…", now, projectId);

        this.effects.enqueue("explore_turn", `${projectId}:explore:${userMsgId}`, {
          projectId,
          triggerId: userMsgId,
          text: cleanText,
          lane: classification.lane,
          planId: draftPlan.id,
          ...(quotes.length > 0 ? { quotes } : {}),
          ...(boundAttachments.length > 0
            ? { attachmentIds: boundAttachments.map((a) => a.id) }
            : {}),
        });
      })();

      this.deps.onBroadcastDispatchUpdated?.(projectId);
    } else {
      const nextGoal = effectiveSummaryText.replace(/\s+/g, " ").trim().slice(0, 180);
      this.deps.db.transaction(() => {
        this.deps.db
          .prepare(
            `UPDATE project_dispatch_threads
             SET status = 'planning',
                 active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
                 latest_digest = ?,
                 last_error = NULL,
                 updated_at = ?
             WHERE project_id = ?`,
          )
          .run(nextGoal, nextGoal, "已接收需求，正在进入总控调度", now, projectId);

        this.effects.enqueue("route_turn", `${projectId}:turn:${userMsgId}`, {
          projectId,
          triggerId: userMsgId,
          text: cleanText,
          ...(authorUserId ? { authorUserId } : {}),
          ...(authorMemberId ? { onBehalfOfMemberId: authorMemberId } : {}),
          ...(quotes.length > 0 ? { quotes } : {}),
          ...(boundAttachments.length > 0
            ? { attachmentIds: boundAttachments.map((a) => a.id) }
            : {}),
          isHandback: false,
        });
      })();

      this.deps.onBroadcastDispatchUpdated?.(projectId);
    }

    const thread = this.deps.db
      .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as Record<string, unknown>;

    return {
      userMessage: {
        id: userMsgId,
        projectId,
        role: "user",
        kind: "text",
        contentMd: cleanText,
        payload: payloadObj,
        status: "sent",
        decisionChoice: null,
        createdAt: now,
        resolvedAt: null,
      },
      thread,
      receipt: {
        messageId: userMsgId,
        routeTarget,
        lane: classification.lane,
        reason: classification.reason,
      },
    };
  }

  async resolveDecision(
    projectId: string,
    messageId: string,
    choiceOrInput: string | ResolveDispatchDecisionInput,
    customNote?: string,
    actor?: OrgDecisionActor,
  ): Promise<void> {
    const row = this.deps.db
      .prepare(
        "SELECT id, kind, status, payload_json FROM dispatch_messages WHERE id = ? AND project_id = ?",
      )
      .get(messageId, projectId) as
      | { id: string; kind: string; status: string; payload_json: string }
      | undefined;
    if (!row) {
      throw new Error(`Decision message '${messageId}' not found`);
    }
    if (row.kind !== "decision_card") {
      throw new ServiceError(
        `Message '${messageId}' is not a decision card`,
        400,
        "INVALID_DECISION_CARD",
      );
    }

    const normalized = normalizeDispatchDecisionReply(
      choiceOrInput,
      customNote,
    );
    if (!normalized.summary) {
      throw new Error("Decision reply must contain choice or freeText");
    }

    // Idempotent guard: already-resolved or superseded cards return cleanly without re-triggering side effects
    if (row.status === "resolved" || row.status === "superseded") {
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      return;
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {}

    const ticketId = extractDecisionTicketId(payload);
    const isMergeDecision = isMergeQueueDecisionPayload(payload);
    const isDependencyDecision = isDependencyDecisionPayload(payload);

    if (ticketId) {
      const ticket = this.engine.getTicket(ticketId);
      const isTicketStillWaiting =
        ticket &&
        ticket.archivedAt === null &&
        (isMergeDecision
          ? ticket.status === "merge_blocked"
          : isDependencyDecision
            ? ticket.status === "waiting_deps" && Boolean(ticket.dependencyBlocked)
            : ticket.status === "waiting_human");
      if (!isTicketStillWaiting) {
        supersedePendingDecisionCards(this.deps.db, projectId, {
          ticketId,
          reason: "关联工单已结束，无需重复处理",
        });
        this.syncProjectThreadState(projectId);
        this.deps.onBroadcastDispatchUpdated?.(projectId);
        return;
      }
    }

    const now = Date.now();
    const chosenLabel = normalized.summary;
    const nextPayload: Record<string, unknown> = {
      ...payload,
      resolution: {
        choice: normalized.choice ?? null,
        freeText: normalized.freeText ?? null,
      },
    };
    this.deps.db
      .prepare(
        `UPDATE dispatch_messages
         SET status = 'resolved', decision_choice = ?, payload_json = ?,
             resolved_by_user_id = ?, resolved_by_member_id = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(
        chosenLabel,
        JSON.stringify(nextPayload),
        actor?.userId ?? null,
        actor?.memberId ?? null,
        now,
        messageId,
      );

    this.orgHooks?.onDecisionResolved?.({
      projectId,
      messageId,
      choice: normalized.choice ?? null,
      freeText: normalized.freeText ?? null,
      summary: chosenLabel,
      actorUserId: actor?.userId ?? null,
      actorMemberId: actor?.memberId ?? null,
    });

    if (ticketId) {
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        excludeMessageIds: new Set([messageId]),
        reason: "同工单决策已确认",
      });
    }

    if (ticketId && isMergeDecision) {
      const rawChoice = (normalized.choice ?? "").trim();
      const rawOptions = Array.isArray(payload.options)
        ? (payload.options as Array<{ id?: unknown; label?: unknown }>)
        : [];
      const matchedOpt = rawChoice
        ? rawOptions.find(
            (o) =>
              (typeof o?.id === "string" && o.id.trim() === rawChoice) ||
              (typeof o?.label === "string" && o.label.trim() === rawChoice),
          )
        : undefined;
      const resolvedActionId =
        typeof matchedOpt?.id === "string" && matchedOpt.id.trim()
          ? matchedOpt.id.trim()
          : rawChoice;

      // Explicit Discard button ALWAYS discards even if the user also typed an explanatory note.
      const isExternalMerged =
        resolvedActionId === "reconcile_external_merge" ||
        (rawChoice.length > 0 && /已在外部合入|外部合入主干|标记为已.*合入/i.test(rawChoice));
      const isDiscard =
        !isExternalMerged &&
        (resolvedActionId === "discard_merge" ||
          (rawChoice.length > 0 && /discard|废弃|取消/i.test(rawChoice)));
      const isGuidanceResume =
        !isDiscard &&
        !isExternalMerged &&
        (resolvedActionId === "resolve_with_guidance" ||
          resolvedActionId === "escalate_retry_merge" ||
          (rawChoice.length > 0 && /指引|唤醒|继续解决/i.test(rawChoice)) ||
          Boolean(normalized.freeText));

      if (isExternalMerged) {
        await this.reconcileExternalMergedTicket(projectId, ticketId, {
          forceManualConfirm: true,
        });
      } else if (isDiscard) {
        await this.discardTicketMerge(projectId, ticketId);
      } else if (isGuidanceResume) {
        const guidanceText =
          normalized.freeText ||
          "请按保留双方功能的原则自动解决当前合并冲突，校验通过后提交并重新申请合入主干。";
        const triggerId = `steer-${crypto.randomUUID().slice(0, 8)}`;
        this.workerStreams.recordUserMessage({
          projectId,
          ticketId,
          assignmentId: this.engine.getTicket(ticketId)?.activeAssignmentId ?? null,
          subject: "human_reply",
          body: guidanceText,
          triggerId,
          deliveryStatus: "queued",
        });
        this.engine.reopenMergeBlockedTicket(ticketId, triggerId, guidanceText, {
          forceEscalateModel: true,
          priorityHuman: true,
        });
        this.effects.kick();
        this.projectTicketState(ticketId);
      } else {
        await this.approveTicketMerge(projectId, ticketId, {
          forceEscalated: true,
        });
      }
      reconcileGlobalDecisionCards(this.deps.db);
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
      return;
    }

    if (ticketId && isDependencyDecision) {
      const rawChoice = (normalized.choice ?? "").trim();
      const rawAbnormal = Array.isArray(payload.abnormalUpstreams)
        ? (payload.abnormalUpstreams as Array<{ ticketId?: string }>)
            .map((u) => (typeof u?.ticketId === "string" ? u.ticketId : ""))
            .filter(Boolean)
        : [];
      const isSkip =
        rawChoice === "skip_and_proceed" || /skip|跳过|放行|立即/i.test(chosenLabel);
      const isCancel =
        rawChoice === "cancel_ticket" || /cancel|取消|终止/i.test(chosenLabel);

      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: this.getTicketCapsuleId(ticketId),
        jobId: ticketId,
        kind: "decision_resolved",
        fromNodeId: "user",
        toNodeId: `worker:${ticketId}`,
        actorRole: "创作者",
        agentId: "human",
        effectiveModelLabel: "依赖决策",
        title: isSkip
          ? "跳过异常前置并放行"
          : isCancel
            ? "一并取消下游工单"
            : "继续等待前置修复",
        detailMd: chosenLabel,
        status: "done",
        createdAt: now,
      });

      if (isSkip) {
        this.engine.skipBlockedDependencies(ticketId, rawAbnormal);
        this.effects.kick();
      } else if (isCancel) {
        await this.stopTicket(projectId, ticketId);
      } else {
        this.engine.markDependencyWaitingForFix(ticketId);
      }

      reconcileGlobalDecisionCards(this.deps.db);
      this.projectTicketState(ticketId);
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
      return;
    }

    if (ticketId) {
      this.clearWaitingHumanTimer(ticketId);
      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: this.getTicketCapsuleId(ticketId),
        jobId: ticketId,
        kind: "decision_resolved",
        fromNodeId: "user",
        toNodeId: `worker:${ticketId}`,
        actorRole: "创作者",
        agentId: "human",
        effectiveModelLabel: "人类决策",
        title: "创作者拍板确认",
        detailMd: chosenLabel,
        status: "done",
        createdAt: now,
      });
      this.engine.deliverHumanReply(ticketId, messageId, chosenLabel);
      reconcileGlobalDecisionCards(this.deps.db);
      this.syncTicketProjection(ticketId);
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      const t = this.engine.getTicket(ticketId);
      if (t?.originScope === "studio_global") {
        this.syncGlobalThreadState();
        this.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
      }
      return;
    }

    if (payload.exploreTurn === true) {
      const rawPlanId =
        typeof payload.explorePlanId === "string" && payload.explorePlanId.trim()
          ? payload.explorePlanId.trim()
          : null;
      const editablePlanId = this.resolveEditableExplorePlanId(projectId, rawPlanId);
      this.effects.enqueue("explore_turn", `${projectId}:explore_decision:${messageId}`, {
        projectId,
        triggerId: messageId,
        text: `【制作人针对探索澄清卡的答复】：${chosenLabel}`,
        lane: "L3_tech_explore",
        ...(editablePlanId ? { planId: editablePlanId } : {}),
      });
    } else {
      this.effects.enqueue("route_turn", `${projectId}:decision:${messageId}`, {
        projectId,
        triggerId: messageId,
        text: `【制作人针对决策确认的回复】：${chosenLabel}`,
        isHandback: false,
      });
    }
    this.syncProjectThreadState(projectId);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
  }

  sendGlobalUserMessage(params: {
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    authorUserId?: string | null;
    canManageProjects?: boolean;
    allowedProjectIds: Set<string> | null;
  }): {
    userMessage: {
      id: string;
      role: "user";
      kind: "text";
      contentMd: string;
      payload: Record<string, unknown>;
      targetProjectIds: string[];
      linkedProjectId: string | null;
      linkedProjectMessageId: string | null;
      status: "sent";
      decisionChoice: null;
      createdAt: number;
      resolvedAt: null;
    };
    thread: Record<string, unknown>;
  } {
    const cleanText = params.text.trim();
    const quotes = extractChatQuotesFromPayload({ quotes: params.quotes });
    const targetProjectIds = Array.from(
      new Set((params.targetProjectIds ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    const resolvedAttachments = this.attachments.resolveGlobalAttachmentsForSend(
      params.attachmentIds ?? [],
    );
    if (
      !hasSendableChatQuoteContent(cleanText, quotes) &&
      resolvedAttachments.length === 0
    ) {
      throw new ServiceError(
        "请输入消息内容或至少附带一张图片",
        400,
        "VALIDATION_ERROR",
      );
    }

    ensureGlobalThreadRow(this.deps.db);
    const now = Date.now();
    const userMsgId = newId("gmsg");
    const boundAttachments = resolvedAttachments.map((att) => ({
      ...att,
      messageId: userMsgId,
    }));
    const payloadObj: Record<string, unknown> = {
      ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
      ...(quotes.length > 0 ? { quotes } : {}),
    };

    this.deps.db.transaction(() => {
      this.deps.db
        .prepare(
          `INSERT INTO studio_dispatch_messages (
             id, role, kind, content_md, payload_json, target_project_ids_json,
             author_user_id, status, created_at
           ) VALUES (?, 'user', 'text', ?, ?, ?, ?, 'sent', ?)`,
        )
        .run(
          userMsgId,
          cleanText,
          JSON.stringify(payloadObj),
          JSON.stringify(targetProjectIds),
          params.authorUserId ?? null,
          now,
        );
      if (boundAttachments.length > 0) {
        this.attachments.bindGlobalAttachmentsToMessage(
          userMsgId,
          boundAttachments.map((a) => a.id),
        );
      }
    })();

    const attachmentSummary = formatDispatchAttachmentSummary(boundAttachments);
    const effectiveSummaryText =
      deriveEffectiveTextWithQuotes(cleanText, quotes) ||
      attachmentSummary ||
      "发送了图片附件";
    const projectNameById = this.buildProjectNameMap();

    const fast =
      quotes.length > 0
        ? ({ handled: false } as const)
        : this.engine.tryDeterministicGlobalFastRoute(
            cleanText || attachmentSummary,
            userMsgId,
            params.allowedProjectIds,
            projectNameById,
          );

    if (fast.handled) {
      const affected = new Set<string>();
      if (fast.ticketIds) {
        for (const tid of fast.ticketIds) {
          const t = this.engine.getTicket(tid);
          if (t) affected.add(t.projectId);
          this.syncTicketProjection(tid);
        }
      }
      if (fast.summary) {
        insertGlobalDispatchMessage(this.deps.db, {
          role: "dispatcher",
          kind: "text",
          contentMd: fast.summary,
          status: "sent",
          targetProjectIds: Array.from(affected),
          payload: { fastPath: true, action: fast.action },
        });
      }
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.(Array.from(affected));
    } else {
      const nextGoal = effectiveSummaryText
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180);
      this.deps.db.transaction(() => {
        this.deps.db
          .prepare(
            `UPDATE studio_dispatch_threads
             SET status = 'planning',
                 active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
                 latest_digest = ?,
                 last_error = NULL,
                 updated_at = ?
             WHERE id = 'global'`,
          )
          .run(nextGoal, nextGoal, "已接收跨项目调度指令，正在分配处理", now);

        this.effects.enqueue("route_global_turn", `global:turn:${userMsgId}`, {
          triggerId: userMsgId,
          text: cleanText,
          targetProjectIds,
          ...(quotes.length > 0 ? { quotes } : {}),
          ...(boundAttachments.length > 0
            ? { attachmentIds: boundAttachments.map((a) => a.id) }
            : {}),
          allowedProjectIds: params.allowedProjectIds
            ? Array.from(params.allowedProjectIds)
            : null,
          authorUserId: params.authorUserId ?? null,
          ...(params.canManageProjects !== undefined
            ? { canManageProjects: params.canManageProjects }
            : {}),
        });
      })();

      this.effects.kick();
      this.deps.onBroadcastStudioDispatchUpdated?.(targetProjectIds);
    }

    const thread = this.deps.db
      .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
      .get() as Record<string, unknown>;

    return {
      userMessage: {
        id: userMsgId,
        role: "user",
        kind: "text",
        contentMd: cleanText,
        payload: payloadObj,
        targetProjectIds,
        linkedProjectId: null,
        linkedProjectMessageId: null,
        status: "sent",
        decisionChoice: null,
        createdAt: now,
        resolvedAt: null,
      },
      thread,
    };
  }

  async resolveGlobalDecision(
    messageId: string,
    choiceOrInput: string | ResolveDispatchDecisionInput,
    customNote?: string,
    allowedProjectIds: Set<string> | null = null,
    context?: {
      authorUserId?: string | null;
      canManageProjects?: boolean;
    },
  ): Promise<void> {
    const row = this.deps.db
      .prepare(
        `SELECT id, kind, status, payload_json, linked_project_id, linked_project_message_id
         FROM studio_dispatch_messages WHERE id = ?`,
      )
      .get(messageId) as
      | {
          id: string;
          kind: string;
          status: string;
          payload_json: string;
          linked_project_id: string | null;
          linked_project_message_id: string | null;
        }
      | undefined;
    if (!row) {
      throw new ServiceError(
        `Global decision message '${messageId}' not found`,
        404,
        "DECISION_NOT_FOUND",
      );
    }
    if (row.kind !== "decision_card") {
      throw new ServiceError(
        `Message '${messageId}' is not a decision card`,
        400,
        "INVALID_DECISION_CARD",
      );
    }

    if (
      row.linked_project_id &&
      allowedProjectIds !== null &&
      !allowedProjectIds.has(row.linked_project_id)
    ) {
      throw new ServiceError(
        `Access denied for project '${row.linked_project_id}'`,
        403,
        "FORBIDDEN",
      );
    }

    const normalized = normalizeDispatchDecisionReply(choiceOrInput, customNote);
    if (!normalized.summary) {
      throw new Error("Decision reply must contain choice or freeText");
    }

    if (row.status === "resolved" || row.status === "superseded") {
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([]);
      return;
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {}

    const chosenLabel = normalized.summary;
    const isCreateProjectConfirm =
      payload.decisionKind === "create_project_confirm" &&
      Boolean(payload.projectDraft && typeof payload.projectDraft === "object");
    const confirmsCreation =
      isCreateProjectConfirm &&
      (normalized.choice === "confirm_create" ||
        /确认创建/.test(chosenLabel) ||
        (/(?:确认|同意|好的|可以|行|开始创建|立即创建|创建吧|建吧)/.test(chosenLabel) &&
          !/(?:取消|不要|暂不|先不|修改|调整)/.test(chosenLabel))) &&
      !/取消/.test(chosenLabel);

    if (confirmsCreation && context?.canManageProjects === false) {
      throw new ServiceError(
        "缺少项目创建权限（project_manage）",
        403,
        "FORBIDDEN",
      );
    }

    const now = Date.now();
    const nextPayload: Record<string, unknown> = {
      ...payload,
      resolution: {
        choice: normalized.choice ?? null,
        freeText: normalized.freeText ?? null,
      },
    };
    this.deps.db
      .prepare(
        `UPDATE studio_dispatch_messages
         SET status = 'resolved', decision_choice = ?, payload_json = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(chosenLabel, JSON.stringify(nextPayload), now, messageId);

    if (row.linked_project_id && row.linked_project_message_id) {
      await this.resolveDecision(
        row.linked_project_id,
        row.linked_project_message_id,
        choiceOrInput,
        customNote,
      );
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([row.linked_project_id]);
      return;
    }

    if (isCreateProjectConfirm) {
      if (confirmsCreation) {
        const draft = payload.projectDraft as GlobalCoordCreateProjectArgs;
        const created = await this.createProjectForGlobalCoordinator(
          {
            name: String(draft.name ?? "新游戏"),
            idea: String(draft.idea ?? "新游戏项目"),
            engineType: draft.engineType ?? "web",
            genre: draft.genre,
            artStyle: draft.artStyle,
            localPath: draft.localPath,
            autoStart: draft.autoStart === true,
          },
          context?.authorUserId ?? null,
        );
        insertGlobalDispatchMessage(this.deps.db, {
          role: "dispatcher",
          kind: "text",
          contentMd: `已创建游戏项目「${created.name}」（引擎：${created.engineType}，slug：${created.slug}）。`,
          status: "sent",
          targetProjectIds: [created.projectId],
          payload: {
            createdProject: {
              id: created.projectId,
              name: created.name,
              slug: created.slug,
              engineType: created.engineType,
              workspacePath: created.workspacePath,
            },
          },
        });
        this.syncProjectThreadState(created.projectId);
        this.deps.onBroadcastDispatchUpdated?.(created.projectId);
        if (normalized.freeText?.trim()) {
          this.effects.enqueue("route_global_turn", `global:decision:${messageId}`, {
            triggerId: messageId,
            text: `【制作人确认创建项目「${created.name}」并补充要求】：${normalized.freeText.trim()}`,
            targetProjectIds: [created.projectId],
            allowedProjectIds: allowedProjectIds
              ? Array.from(new Set([...allowedProjectIds, created.projectId]))
              : null,
            authorUserId: context?.authorUserId ?? null,
            ...(context?.canManageProjects !== undefined
              ? { canManageProjects: context.canManageProjects }
              : {}),
          });
          this.effects.kick();
        }
        this.syncGlobalThreadState();
        this.deps.onBroadcastStudioDispatchUpdated?.([created.projectId]);
        return;
      }

      if (!normalized.freeText?.trim()) {
        insertGlobalDispatchMessage(this.deps.db, {
          role: "dispatcher",
          kind: "text",
          contentMd: "已取消本次项目创建。",
          status: "sent",
          payload: {},
        });
        this.syncGlobalThreadState();
        this.deps.onBroadcastStudioDispatchUpdated?.([]);
        return;
      }
    }

    this.effects.enqueue("route_global_turn", `global:decision:${messageId}`, {
      triggerId: messageId,
      text: `【制作人针对确认卡的回复】：${chosenLabel}`,
      targetProjectIds: [],
      allowedProjectIds: allowedProjectIds
        ? Array.from(allowedProjectIds)
        : null,
      authorUserId: context?.authorUserId ?? null,
      ...(context?.canManageProjects !== undefined
        ? { canManageProjects: context.canManageProjects }
        : {}),
    });
    this.effects.kick();
    this.syncGlobalThreadState();
    this.deps.onBroadcastStudioDispatchUpdated?.([]);
  }

  private readGlobalProducerUtterancesForTrigger(
    triggerId: string,
  ): ProducerUtterance[] {
    try {
      const row = this.deps.db
        .prepare(
          `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
           FROM studio_dispatch_messages
           WHERE id = ?
           LIMIT 1`,
        )
        .get(triggerId) as
        | {
            id: string;
            role: string;
            kind: string;
            content_md?: string;
            payload_json?: string;
            decision_choice?: string | null;
            created_at: number;
          }
        | undefined;
      if (!row) return [];

      if (row.role === "user") {
        const text = row.content_md?.trim() ?? "";
        return text
          ? [
              {
                triggerId: row.id,
                source: "user_message",
                text,
                createdAt: row.created_at,
              },
            ]
          : [];
      }

      if (row.kind === "decision_card") {
        const current = extractGlobalDecisionReplyFromRow(row);
        if (!current.replyText) return [];

        const utterances: ProducerUtterance[] = [];
        const latestUser = this.deps.db
          .prepare(
            `SELECT id, content_md, created_at FROM studio_dispatch_messages
             WHERE role = 'user' AND created_at <= ?
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(row.created_at) as
          | { id: string; content_md?: string; created_at: number }
          | undefined;
        if (latestUser?.content_md?.trim()) {
          utterances.push({
            triggerId: latestUser.id,
            source: "user_message",
            text: latestUser.content_md.trim(),
            createdAt: latestUser.created_at,
          });
        }

        const minCreatedAt = latestUser?.created_at ?? 0;
        const intermediateCards = this.deps.db
          .prepare(
            `SELECT id, content_md, payload_json, decision_choice, created_at
             FROM studio_dispatch_messages
             WHERE kind = 'decision_card' AND status = 'resolved'
               AND created_at > ? AND created_at < ?
             ORDER BY created_at ASC LIMIT 4`,
          )
          .all(minCreatedAt, row.created_at) as Array<{
          id: string;
          content_md?: string;
          payload_json?: string;
          decision_choice?: string | null;
          created_at: number;
        }>;
        for (const card of intermediateCards) {
          const parsed = extractGlobalDecisionReplyFromRow(card);
          if (parsed.ticketId || !parsed.replyText) continue;
          utterances.push({
            triggerId: card.id,
            source: "decision_reply",
            text: parsed.replyText,
            ...(parsed.questionContext
              ? { questionContext: parsed.questionContext }
              : {}),
            createdAt: card.created_at,
          });
        }

        utterances.push({
          triggerId: row.id,
          source: "decision_reply",
          text: current.replyText,
          ...(current.questionContext
            ? { questionContext: current.questionContext }
            : {}),
          createdAt: row.created_at,
        });
        return utterances;
      }

      return [];
    } catch {
      return [];
    }
  }

  private isGlobalRowVisible(
    row: {
      linked_project_id: string | null;
      target_project_ids_json: string;
    },
    payload: Record<string, unknown>,
    allowedProjectIds: Set<string> | null,
  ): boolean {
    if (allowedProjectIds === null) return true;
    if (row.linked_project_id && !allowedProjectIds.has(row.linked_project_id)) {
      return false;
    }
    const targetIds = parseJsonStringArraySafe(row.target_project_ids_json);
    if (
      targetIds.length > 0 &&
      !targetIds.some((pid) => allowedProjectIds.has(pid))
    ) {
      return false;
    }
    const createdProj =
      payload.createdProject && typeof payload.createdProject === "object"
        ? (payload.createdProject as Record<string, unknown>)
        : null;
    if (
      createdProj &&
      typeof createdProj.id === "string" &&
      createdProj.id.trim() &&
      !allowedProjectIds.has(createdProj.id.trim())
    ) {
      return false;
    }
    return true;
  }

  private readGlobalRecentProducerContext(
    _triggerId?: string,
    allowedProjectIds: Set<string> | null = null,
  ): string[] {
    try {
      const rows = this.deps.db
        .prepare(
          `SELECT id, role, kind, content_md, payload_json, decision_choice,
                  linked_project_id, target_project_ids_json
           FROM studio_dispatch_messages
           WHERE role = 'user' OR (kind = 'decision_card' AND status = 'resolved')
           ORDER BY created_at DESC, rowid DESC
           LIMIT 30`,
        )
        .all() as Array<{
        id: string;
        role: string;
        kind: string;
        content_md: string;
        payload_json: string;
        decision_choice: string | null;
        linked_project_id: string | null;
        target_project_ids_json: string;
      }>;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const r of rows) {
        const parsed = extractGlobalDecisionReplyFromRow(r);
        if (parsed.payload.boundaryBlocked) continue;
        if (!this.isGlobalRowVisible(r, parsed.payload, allowedProjectIds)) {
          continue;
        }
        const text =
          r.role === "user"
            ? r.content_md.trim()
            : r.kind === "decision_card"
              ? parsed.replyText
              : "";
        if (!text || seen.has(text)) continue;
        seen.add(text);
        out.push(text);
        if (out.length >= 15) break;
      }
      return out;
    } catch {
      return [];
    }
  }

  private readGlobalDispatchHistory(
    input: GlobalCoordReadHistoryArgs & {
      allowedProjectIds: Set<string> | null;
    },
  ): {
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
  } {
    let beforeRowId: number | null = null;
    if (input.beforeMessageId) {
      const anchor = this.deps.db
        .prepare(
          "SELECT rowid AS rid FROM studio_dispatch_messages WHERE id = ? LIMIT 1",
        )
        .get(input.beforeMessageId) as { rid: number } | undefined;
      if (!anchor) {
        return { messages: [], hasMore: false, totalMatched: 0 };
      }
      beforeRowId = anchor.rid;
    }

    const rows = (
      beforeRowId !== null
        ? this.deps.db
            .prepare(
              `SELECT rowid AS rid, id, role, kind, status, content_md, payload_json,
                      decision_choice, linked_project_id, target_project_ids_json, created_at
               FROM studio_dispatch_messages
               WHERE rowid < ?
               ORDER BY rowid ASC`,
            )
            .all(beforeRowId)
        : this.deps.db
            .prepare(
              `SELECT rowid AS rid, id, role, kind, status, content_md, payload_json,
                      decision_choice, linked_project_id, target_project_ids_json, created_at
               FROM studio_dispatch_messages
               ORDER BY rowid ASC`,
            )
            .all()
    ) as Array<{
      rid: number;
      id: string;
      role: string;
      kind: string;
      status: string;
      content_md: string;
      payload_json: string;
      decision_choice: string | null;
      linked_project_id: string | null;
      target_project_ids_json: string;
      created_at: number;
    }>;

    const queryLower = input.query?.trim().toLowerCase() || "";
    const roleFilter = input.role ?? "all";

    const matched: Array<{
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
    }> = [];

    for (const r of rows) {
      if (r.kind === "error") continue;
      const extracted = extractGlobalDecisionReplyFromRow(r);
      const payload = extracted.payload;
      if (payload.boundaryBlocked) continue;
      if (!this.isGlobalRowVisible(r, payload, input.allowedProjectIds)) {
        continue;
      }

      const isProducerTurn =
        r.role === "user" ||
        (r.kind === "decision_card" && Boolean(extracted.replyText));
      if (roleFilter === "user" && !isProducerTurn) continue;
      if (roleFilter === "dispatcher" && isProducerTurn) continue;

      const rawCreated =
        payload.createdProject && typeof payload.createdProject === "object"
          ? (payload.createdProject as Record<string, unknown>)
          : null;
      const createdProject =
        rawCreated &&
        typeof rawCreated.id === "string" &&
        rawCreated.id.trim() &&
        typeof rawCreated.name === "string" &&
        rawCreated.name.trim()
          ? {
              id: rawCreated.id.trim(),
              name: rawCreated.name.trim(),
              ...(typeof rawCreated.slug === "string" && rawCreated.slug.trim()
                ? { slug: rawCreated.slug.trim() }
                : {}),
              ...(typeof rawCreated.engineType === "string" &&
              rawCreated.engineType.trim()
                ? { engineType: rawCreated.engineType.trim() }
                : {}),
            }
          : null;

      const effectiveDecisionChoice =
        extracted.replyText || r.decision_choice?.trim() || null;

      if (queryLower) {
        const haystack = [
          r.content_md,
          effectiveDecisionChoice ?? "",
          createdProject?.name ?? "",
          createdProject?.slug ?? "",
        ]
          .join("\n")
          .toLowerCase();
        if (!haystack.includes(queryLower)) continue;
      }

      matched.push({
        id: r.id,
        role: r.role,
        kind: r.kind,
        status: r.status,
        contentMd: r.content_md,
        decisionChoice: effectiveDecisionChoice,
        ...(createdProject ? { createdProject } : {}),
        createdAt: r.created_at,
      });
    }

    const limit = Math.min(60, Math.max(1, input.limit ?? 20));
    const slice = matched.slice(-limit);
    return {
      messages: slice,
      hasMore: matched.length > slice.length,
      totalMatched: matched.length,
    };
  }

  private async handleRouteGlobalTurnEffect(payload: {
    triggerId: string;
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    allowedProjectIds?: string[] | null;
    authorUserId?: string | null;
    canManageProjects?: boolean;
  }): Promise<void> {
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (!this.started) {
      await this.mcpGateway.start();
    }
    ensureGlobalThreadRow(this.deps.db);
    const settings = this.readSettingsSnapshot();
    const threadOverride = this.deps.db
      .prepare(
        "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
      )
      .get() as
      | { dispatcher_agent: string | null; dispatcher_model: string | null }
      | undefined;
    let effectiveDispatcherAgent =
      threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
    let effectiveDispatcherModel =
      threadOverride?.dispatcher_model?.trim() || settings.dispatcherModel || "";

    const allowedSet =
      Array.isArray(payload.allowedProjectIds)
        ? new Set(payload.allowedProjectIds)
        : null;
    const allProjects = this.deps.projectService
      .listProjects()
      .filter((p) => !allowedSet || allowedSet.has(p.id));
    const ticketsBefore = this.engine.listAllTickets({
      allowedProjectIds: allowedSet,
    });
    const isTerminalTicketStatus = (s: TicketStatus): boolean =>
      s === "merged" || s === "failed" || s === "stopped";
    const activeTickets = ticketsBefore.filter(
      (t) => !isTerminalTicketStatus(t.status),
    );
    const completedTickets = ticketsBefore.filter((t) =>
      isTerminalTicketStatus(t.status),
    );
    const projectNameById = this.buildProjectNameMap();

    const projectIndexLines =
      allProjects.length === 0
        ? "（暂无项目）"
        : allProjects
            .map((p) => {
              const activeCount = activeTickets.filter(
                (t) => t.projectId === p.id,
              ).length;
              return `- ${p.id} | name=${p.name} | slug=${p.slug} | engine=${p.engineType} | status=${p.status} | activeTickets=${activeCount}`;
            })
            .join("\n");

    const promptImages = this.attachments.listGlobalPromptImagesForTriggers(
      [payload.triggerId],
      payload.attachmentIds,
    );
    const attachmentContextBlock =
      promptImages.length > 0
        ? [
            `附带图片（共 ${promptImages.length} 张）：`,
            ...promptImages.map(
              (img) =>
                `- [attachmentId=${img.attachmentId}] ${img.name} (${img.mimeType})`,
            ),
          ].join("\n")
        : "";
    const attachedQuotes = this.resolveQuotesFromTrigger(
      "global",
      payload.triggerId,
      payload.quotes,
    );
    const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
      channel: "global_coordinator",
    });
    const messageBodyForPrompt =
      payload.text.trim() ||
      (attachedQuotes.length > 0
        ? deriveEffectiveTextWithQuotes("", attachedQuotes)
        : promptImages.length > 0
          ? "（制作人仅发送了图片附件）"
          : "");

    const { explicitProjects, inferredProjects } = matchMentionedProjectsInText(
      messageBodyForPrompt,
      allProjects,
      payload.targetProjectIds ?? [],
      2,
    );

    const buildPreloadedProjectDetails = (isWarm: boolean): {
      text: string;
      injectedProjectIds: string[];
    } => {
      const injectedProjectIds: string[] = [];
      const formatProjectSection = (
        p: (typeof allProjects)[number],
        header: string,
      ): string => {
        const root = this.resolveProjectRoot(p.id);
        const includeLedgers =
          !isWarm || !this.globalWarmInjectedProjectIds.has(p.id);
        const constraintsExcerpt = includeLedgers
          ? readLedgerExcerptReadOnly(root, "CONSTRAINTS.md", 1000)
          : "";
        const digestExcerpt = includeLedgers
          ? readLedgerExcerptReadOnly(root, "STATE_DIGEST.md", 1000)
          : "";
        if (includeLedgers) {
          injectedProjectIds.push(p.id);
        }
        const projActive = activeTickets
          .filter((t) => t.projectId === p.id)
          .map((t) => `  * ${t.id} (${t.status}) ${t.title}`)
          .join("\n");
        const projRecentDone = completedTickets
          .filter((t) => t.projectId === p.id)
          .slice(-3)
          .map((t) => `  * ${t.id} (${t.status}) ${t.title}`)
          .join("\n");
        return [
          `${header} ${p.name} (${p.id}):`,
          projActive ? `当前活动工单：\n${projActive}` : "当前暂无活动工单",
          projRecentDone ? `近期完结工单（最多3条）：\n${projRecentDone}` : "",
          constraintsExcerpt ? `硬约束摘要：\n${constraintsExcerpt}` : "",
          digestExcerpt ? `状态摘要：\n${digestExcerpt}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      };

      const blocks = [
        ...explicitProjects.map((p) =>
          formatProjectSection(p, "[已锚定目标项目]"),
        ),
        ...inferredProjects.map((p) =>
          formatProjectSection(
            p,
            "[已预加载疑似提及项目只读账本（仅作只读参考，无需重复调用 global_coord_get_project_digest；若目标仍有歧义仍须先调用 global_coord_ask_user 确认）]",
          ),
        ),
      ];
      return { text: blocks.join("\n\n"), injectedProjectIds };
    };

    const activeTicketSummary =
      activeTickets.length === 0
        ? "当前全工作室暂无活动工单"
        : activeTickets
            .slice(0, 20)
            .map((t) => {
              const kindTag = isParallelResearchTicket(t) ? "research" : "write";
              const depsSuffix =
                t.dependsOn.length > 0
                  ? ` | deps=[${t.dependsOn.join(",")}]`
                  : "";
              const barrierSuffix =
                t.dependencySpec?.barrier && t.dependencySpec.barrier !== "none"
                  ? ` | barrier=${t.dependencySpec.barrier}`
                  : "";
              return `- [${projectNameById.get(t.projectId) ?? t.projectId}] ${t.id} | status=${t.status} | kind=${kindTag} | role=${t.roleLabel}${depsSuffix}${barrierSuffix} | title=${t.title}`;
            })
            .join("\n");

    const buildGlobalPrompt = (): {
      prompt: string;
      injectedProjectIds: string[];
    } => {
      const liveOutputLanguage = this.readSettingsSnapshot().outputLanguage;
      const mcpNs = resolveMcpServerName("global_coordinator");
      const isWarm =
        this.driver.hasWarmCoordinator?.(
          STUDIO_GLOBAL_COORD_KEY,
          effectiveDispatcherAgent,
          effectiveDispatcherModel || null,
        ) ?? false;
      if (!isWarm) {
        this.globalWarmInjectedProjectIds.clear();
      }
      const { text: preloadedDetails, injectedProjectIds } =
        buildPreloadedProjectDetails(isWarm);

      if (isWarm) {
        return {
          injectedProjectIds,
          prompt: [
            `[triggerId=${payload.triggerId}] 工作室通用区增量调度消息：`,
            messageBodyForPrompt,
            quotesContextBlock,
            attachmentContextBlock,
            preloadedDetails,
            "",
            "权限内项目清单：",
            projectIndexLines,
            "",
            "当前跨项目活动工单摘要：",
            activeTicketSummary,
            "",
            `OpenCode \`execute\` 请直接调用 \`tools.${mcpNs}.<tool>\`（无需 \`tools.search\`）：常用 \`global_coord_route\`（可带 \`replyText\` 一步回复；存在前置等待或发版汇聚需求时必须在 \`dependsOn\` / \`dependsOnKeys\` / \`dependencySpec.barrier='snapshot_active'\` 中声明，或用 \`kind: 'update_deps'\` 调整依赖）、\`global_coord_create_project\`、\`global_coord_read_history\`、\`global_coord_update_project_status\`、\`global_coord_get_studio_health\`、\`global_coord_list_capabilities\`、\`global_coord_get_ticket_report\`、\`global_coord_retry_ticket\`、\`global_coord_request_status\`、\`global_coord_ask_user\`、\`global_coord_reply\`；调用回复/确认工具后请立即结束回合。若制作人承接前文要求创建项目或推进既有诉求，优先复用当前会话上下文或调用 \`global_coord_read_history\` 提取既有项目名称/定位/引擎后直接调用 \`global_coord_create_project\` / \`global_coord_route\` 执行。严禁盲猜项目或在正文产出技术方案/竞品分析/复刻方案（即使工具异常也严禁直接输出方案长文）。系统会自动锚定制作人原话逐字原文并拦截 \`verbatim_tampered\` / \`contradictory_negation\` 偏差。`,
            "",
            buildOutputLanguageReminder(liveOutputLanguage),
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }

      const handoffBrief = this.pendingCoordinatorHandoffContext.get(
        STUDIO_GLOBAL_COORD_KEY,
      );
      const recentGlobalMessages = this.loadRecentCoordinatorMessages("global", null, 40);
      const contextHistoryBlock = handoffBrief
        ? buildCoordinatorHandoffContext({
            scope: "global",
            messages: recentGlobalMessages,
            fromProviderId: handoffBrief.fromProviderId,
            fromModelId: handoffBrief.fromModelId,
            toProviderId: effectiveDispatcherAgent,
            toModelId: effectiveDispatcherModel || null,
            mode: handoffBrief.mode,
            reason: handoffBrief.reason,
            excludeMessageId: payload.triggerId,
            outputLanguage: liveOutputLanguage,
          }).markdown
        : buildCoordinatorHistoryContext({
            scope: "global",
            messages: recentGlobalMessages,
            excludeMessageId: payload.triggerId,
            outputLanguage: liveOutputLanguage,
          }).markdown;

      return {
        injectedProjectIds,
        prompt: [
          "你是 GameStudio 工作室通用区的跨项目 Superintend 全局总控调度中心。",
          "你的定位是「工作室全局调度与生命周期管理台」：负责受理跨项目诉求、创建/启停项目、查询全局态势与报告、将研发/调研工单精准派发给目标项目 Worker 并将结果转呈制作人。",
          "你处于严格沙箱模式：禁止读取源码或执行命令行，请仅使用 `global_coord_*` MCP 工具完成调度；严禁产出任何技术方案、架构设计、拓扑链、竞品/复刻长文或实现步骤。",
          "",
          buildOutputLanguageDirective(liveOutputLanguage, "global_coordinator"),
          "",
          `[triggerId=${payload.triggerId}]`,
          "制作人指令：",
          messageBodyForPrompt,
          quotesContextBlock,
          attachmentContextBlock,
          contextHistoryBlock,
          preloadedDetails,
          "",
          "权限内项目清单：",
          projectIndexLines,
          "",
          "当前跨项目活动工单摘要：",
          activeTicketSummary,
          "",
          "角色边界红线：",
          ...COORDINATOR_ROLE_BOUNDARY_RULES.allowed.map((l) => `- [允许] ${l}`),
          ...COORDINATOR_ROLE_BOUNDARY_RULES.forbidden.map((l) => `- [严禁] ${l}`),
          `- [例外澄清] ${COORDINATOR_ROLE_BOUNDARY_RULES.exceptionClarification}`,
          "",
          "工单目标保真规范（系统自动锚定逐字原文，并执行 `verbatim_tampered` / `contradictory_negation` 结构性拦截）：",
          ...MANDATE_FIDELITY_PROMPT_RULES.map((l) => `- [保真] ${l}`),
          "",
          "前置依赖调度规则（系统将执行 `DEPENDENCY_INTENT_UNBOUND` 防漏拦截与环检测）：",
          ...DEPENDENCY_SCHEDULING_PROMPT_RULES.map((l) => `- [依赖] ${l}`),
          "",
          `OpenCode Code-Mode (\`execute\`) 直调速查（请直接调用 \`tools.${mcpNs}.<tool>\`，禁止先执行 \`tools.search\` 摸索工具名）：`,
          `[只读态势与查询]`,
          `- 列项目摘要：\`await tools.${mcpNs}.global_coord_list_projects({})\``,
          `- 查工单明细：\`await tools.${mcpNs}.global_coord_list_tickets({ projectId?, status? })\``,
          `- 查项目账本：\`await tools.${mcpNs}.global_coord_get_project_digest({ projectId })\``,
          `- 查工单报告：\`await tools.${mcpNs}.global_coord_get_ticket_report({ projectId, ticketId })\``,
          `- 查工作室健康/槽位/额度：\`await tools.${mcpNs}.global_coord_get_studio_health({})\``,
          `- 查可用能力包：\`await tools.${mcpNs}.global_coord_list_capabilities({ projectId?, category?, limit? })\``,
          `- 查历史调度对话：\`await tools.${mcpNs}.global_coord_read_history({ limit?, beforeMessageId?, query?, role? })\``,
          `[项目生命周期管理（需 project_manage 权限）]`,
          `- 新建/导入项目：\`await tools.${mcpNs}.global_coord_create_project({ name, idea, engineType?, genre?, artStyle?, localPath?, autoStart?, requireConfirmation?, triggerId })\`（创建托管新项目后可紧接在同一轮调用 \`global_coord_route\` 为其派发首条工单；传入 \`localPath\` 或 \`requireConfirmation: true\` 时会自动弹确认卡）`,
          `- 调整项目状态（非破坏性）：\`await tools.${mcpNs}.global_coord_update_project_status({ projectId, status: "active"|"paused"|"archived", reason? })\``,
          `[跨项目调度与工单控制]`,
          `- 派单/并入/改依赖/终止并一步回复：\`await tools.${mcpNs}.global_coord_route({ decisions: [{ kind: "accept"|"attach"|"update_deps"|"stop"|"ignore", triggerId, projectId, title?, mandate?, roleLabel?, taskType?, requiredTags?, difficulty?, localKey?, dependsOn?, dependsOnKeys?, dependencySpec?, addDependsOn?, removeDependsOn?, detachBarrier?, ticketId?, note?, reason? }], replyText? })\`${(() => {
            const custom = this.readSettingsSnapshot().modelPool.customTags.map((t) => `${t.id}(${t.label})`);
            return `（\`accept\` 可选 \`requiredTags\` 填写能力列：核心 ${MATRIX_CORE_CAPABILITIES.join(" / ")}${custom.length > 0 ? `；自定义 ${custom.join(" / ")}` : ""}，配合 \`difficulty: "low"|"medium"|"high"\` 自动选模；未指定则默认自动调度，严禁填写未选模型）`;
          })()}`,
          `- 追加只读背景：\`await tools.${mcpNs}.global_coord_note({ projectId, ticketId, text })\``,
          `- 重试失败/停止工单：\`await tools.${mcpNs}.global_coord_retry_ticket({ projectId, ticketId })\``,
          `- 催报运行中工单进展：\`await tools.${mcpNs}.global_coord_request_status({ projectId, ticketId })\``,
          `[制作人沟通]`,
          `- 歧义反问/确认卡：\`await tools.${mcpNs}.global_coord_ask_user({ question, options?, kind? })\``,
          `- 纯状态/报告转呈回复：\`await tools.${mcpNs}.global_coord_reply({ text })\``,
          "",
          "跨项目调度准则：",
          "1. 明确指向已有项目（`@项目` 或语义 100% 明确）：直接使用已预注入账本（未注入时调用 `global_coord_get_project_digest`），一次调用 `global_coord_route` 派单并附带 `replyText` 一步回复（mandate 仅复述制作人诉求、硬约束与「具体技术方案由 Worker 自主设计」）；",
          "2. 要求新建/立项/导入游戏项目（含「帮我创建这个项目 / 按前面聊的建项目 / 现在能创建项目了吗」等承接前文的指令）：必须优先从历史会话上下文或调用 `global_coord_read_history` 提取已提及的项目名称、想法/定位与引擎偏好，并直接调用 `global_coord_create_project` 完成创建（严禁在历史已有项目信息时仍反问让制作人重说或只聊不做）；若需立即展开调研/研发/复刻，紧接着在同轮使用返回的 `projectId` 调用 `global_coord_route(accept)` 派单；仅当历史与本轮均完全未提供项目名称时，才说明缺少名称并引导确认；",
          "3. 查询全局状态/额度/能力/报告或重启/催报工单：先调用对应只读/控制工具取得真实数据，再通过 `global_coord_reply` 如实转呈；",
          "4. 归属项目不明确且需落在已有项目：严禁盲猜——调用 `global_coord_ask_user(kind='project_disambiguation', options=[...候选项目名, '新建一个独立项目来承接'])`；即使工具调用出错也绝不在正文里擅自输出技术方案或竞品复刻方案。",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    };

    const globalCoordToken = this.mcpGateway.issueToken({
      role: "global_coordinator",
      projectId: STUDIO_GLOBAL_COORD_KEY,
      allowedProjectIds: allowedSet,
      authorUserId: payload.authorUserId ?? null,
      ...(payload.canManageProjects !== undefined
        ? { canManageProjects: payload.canManageProjects }
        : {}),
    });
    const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(globalCoordToken);

    this.isGlobalCoordTurnRunning = true;
    this.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
      providerId: effectiveDispatcherAgent,
      modelId: effectiveDispatcherModel || null,
      resolvedModelId: null,
      startedAt: Date.now(),
    });
    this.globalCoordTurnActed = false;
    this.globalCoordLiveDigest = "通用总控已接管，正在准备跨项目调度上下文…";
    this.globalTurnCreatedDecisionIds = new Set();
    this.syncGlobalThreadState();
    this.deps.onBroadcastStudioDispatchUpdated?.(payload.targetProjectIds ?? []);
    const coordRecoveryKey = `coord:${STUDIO_GLOBAL_COORD_KEY}`;
    const coordVisitedPools = new Set<string>();
    const coordFailedProviders = new Set<string>();
    const attemptedProviders: string[] = [];
    const primaryDispatcherAgent = effectiveDispatcherAgent;
    let retriedAfterToolError = false;

    try {
      for (let coordHop = 0; coordHop <= DEFAULT_MAX_HANDOFF_HOPS; coordHop++) {
        const effectiveCheckModel = await this.resolveEffectiveModelId(
          effectiveDispatcherAgent,
          effectiveDispatcherModel || null,
        );
        if (!this.driver.getCachedProviders?.() && !this.lastKnownProviders) {
          this.lastKnownProviders = await this.driver.listProviders(false).catch(() => []);
        }
        const knownProviders =
          this.driver.getCachedProviders?.() ?? this.lastKnownProviders ?? [];
        const configuredProvider = knownProviders.find(
          (p) => p.id === effectiveDispatcherAgent,
        );
        if (configuredProvider && configuredProvider.available === false) {
          coordFailedProviders.add(effectiveDispatcherAgent);
          const preFallback = pickFallbackCoordinatorProvider(
            knownProviders,
            effectiveDispatcherAgent,
            coordFailedProviders,
          );
          if (preFallback) {
            this.globalWarmInjectedProjectIds.clear();
            await this.driver
              .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
              .catch(() => undefined);
            effectiveDispatcherAgent = preFallback;
            effectiveDispatcherModel = "";
            this.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
              providerId: preFallback,
              modelId: null,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
          }
        }
        if (!attemptedProviders.includes(effectiveDispatcherAgent)) {
          attemptedProviders.push(effectiveDispatcherAgent);
        }
        const proactiveCooldown = await this.getPoolCooldownForTarget(
          effectiveDispatcherAgent,
          effectiveCheckModel,
          settings,
        );
        const needsGlobalImageCheck = promptImages.length > 0 && coordHop === 0;
        if (needsGlobalImageCheck) {
          const imgCheck = await this.resolveCapabilityDispatch({
            settings,
            request: {
              activity: "dispatch_coordinate",
              phase: "initial",
              contextHints: {
                hasImages: true,
                explicitOverride: {
                  providerId: effectiveDispatcherAgent,
                  modelId: effectiveCheckModel ?? "",
                },
              },
              strictExplicitOverride: true,
              visitedPools: coordVisitedPools,
            },
          });
          if (!imgCheck.resolved) {
            const fo = await this.resolveFailoverForTarget({
              currentProviderId: effectiveDispatcherAgent,
              currentModelId: effectiveCheckModel,
              activity: "dispatch_coordinate",
              hasImages: true,
              taskType: "design",
              ticketModelTier: "t2",
              settings,
              visitedPools: coordVisitedPools,
              handoffCount: coordHop,
            });
            if (!fo.switched) {
              this.deps.db
                .prepare(
                  "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
                )
                .run(fo.userMessage.slice(0, 500), Date.now());
              insertGlobalDispatchMessage(this.deps.db, {
                role: "system",
                kind: "error",
                contentMd: `通用总控调度异常：${fo.userMessage}`,
                status: "sent",
                payload: { category: "missing_vision_capability", dispatchDecision: fo.dispatchDecision ?? null },
              });
              return;
            }
            this.globalWarmInjectedProjectIds.clear();
            await this.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
            effectiveDispatcherAgent = fo.providerId;
            effectiveDispatcherModel = fo.modelId;
          }
        }
        if (proactiveCooldown) {
          const curPoolKey = this.quotaCooldowns.buildPoolKey(
            effectiveDispatcherAgent,
            this.extractPoolIdForTarget(effectiveDispatcherAgent, effectiveCheckModel),
          );
          coordVisitedPools.add(curPoolKey);
          const fo = await this.resolveFailoverForTarget({
            currentProviderId: effectiveDispatcherAgent,
            currentModelId: effectiveCheckModel,
            activity: "dispatch_coordinate",
            hasImages: promptImages.length > 0,
            taskType: "design",
            ticketModelTier: "t2",
            settings,
            visitedPools: coordVisitedPools,
            handoffCount: coordHop,
          });
          if (!fo.switched) {
            this.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(fo.userMessage.slice(0, 500), Date.now());
            insertGlobalDispatchMessage(this.deps.db, {
              role: "system",
              kind: "error",
              contentMd: `通用总控调度异常：${fo.userMessage}`,
              status: "sent",
              payload: { category: "quota_exhausted" },
            });
            return;
          }
          this.globalWarmInjectedProjectIds.clear();
          await this.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
          effectiveDispatcherAgent = fo.providerId;
          effectiveDispatcherModel = fo.modelId;
        }

        const { prompt, injectedProjectIds } = buildGlobalPrompt();
        let runtimeResolvedModel: string | null = null;
        let sawToolError = false;
        try {
          const handle = await this.driver.startCoordinatorTurn({
            projectId: STUDIO_GLOBAL_COORD_KEY,
            role: "global_coordinator",
            allowedProjectIds: allowedSet,
            authorUserId: payload.authorUserId ?? null,
            ...(payload.canManageProjects !== undefined
              ? { canManageProjects: payload.canManageProjects }
              : {}),
            providerId: effectiveDispatcherAgent,
            modelId: effectiveDispatcherModel || null,
            modelEffort:
              threadOverride?.dispatcher_agent?.trim() ||
              threadOverride?.dispatcher_model?.trim()
                ? null
                : settings.dispatcherEffort || null,
            prompt,
            ...(promptImages.length > 0 ? { images: promptImages } : {}),
            mcpToken: globalCoordToken,
            mcpHttpUrl,
            onModelResolved: (m) => {
              runtimeResolvedModel = m;
              const runState = this.activeCoordinatorRuns.get(
                STUDIO_GLOBAL_COORD_KEY,
              );
              if (runState) {
                runState.resolvedModelId = m;
              }
              this.syncGlobalThreadState();
              this.deps.onBroadcastStudioDispatchUpdated?.(
                payload.targetProjectIds ?? [],
              );
            },
            onUpdate: (ev) => {
              if (isCoordinatorToolErrorUpdate(ev)) {
                sawToolError = true;
              }
              if (this.closed || this.globalCoordTurnActed) return;
              const nextDigest = describeCoordinatorLiveUpdate(ev, "global");
              if (nextDigest && nextDigest !== this.globalCoordLiveDigest) {
                this.globalCoordLiveDigest = nextDigest;
                this.syncGlobalThreadState();
                this.deps.onBroadcastStudioDispatchUpdated?.(
                  payload.targetProjectIds ?? [],
                );
              }
            },
          });
          for (const pid of injectedProjectIds) {
            this.globalWarmInjectedProjectIds.add(pid);
          }
          this.pendingCoordinatorHandoffContext.delete(STUDIO_GLOBAL_COORD_KEY);
          this.recoveryTracker.clear(coordRecoveryKey);

          if (!this.globalCoordTurnActed && sawToolError && !retriedAfterToolError) {
            retriedAfterToolError = true;
            this.globalWarmInjectedProjectIds.clear();
            await this.driver
              .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
              .catch(() => undefined);
            continue;
          }

          const rawFallbackText = handle.text.trim();
          if (rawFallbackText) {
            const fallbackAudit = auditCoordinatorBoundary({
              channel: "global_coord_raw_fallback",
              text: rawFallbackText,
            });
            if (!fallbackAudit.allowed) {
              insertGlobalDispatchMessage(this.deps.db, {
                role: "system",
                kind: "text",
                contentMd:
                  "已拦截通用总控越界原始回复（包含非调度类方案/架构预览，未向对话流输出）。请继续说明调度目标或发送 /status 查看状态。",
                status: "sent",
                payload: {
                  boundaryBlocked: true,
                  channel: "global_coord_raw_fallback",
                  violations: fallbackAudit.violations,
                },
              });
            } else {
              const latestGlobalMsg = this.deps.db
                .prepare(
                  "SELECT kind FROM studio_dispatch_messages ORDER BY created_at DESC, rowid DESC LIMIT 1",
                )
                .get() as { kind: string } | undefined;
              if (
                !this.globalCoordTurnActed &&
                latestGlobalMsg?.kind !== "decision_card"
              ) {
                supersedePendingGlobalDecisionCards(this.deps.db, {
                  onlyStandaloneCoordinatorCards: true,
                  excludeMessageIds: this.globalTurnCreatedDecisionIds,
                  reason: "已由后续通用调度处理",
                });
                insertGlobalDispatchMessage(this.deps.db, {
                  role: "dispatcher",
                  kind: "text",
                  contentMd: rawFallbackText,
                  status: "sent",
                  payload: {},
                });
              }
            }
          }
          if (!this.globalCoordTurnActed) {
            this.globalWarmInjectedProjectIds.clear();
            await this.driver
              .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
              .catch(() => undefined);
          }
          return;
        } catch (err) {
          if (err instanceof EffectShutdownAbortError || this.closed) {
            throw err instanceof EffectShutdownAbortError
              ? err
              : new EffectShutdownAbortError("Server shutting down");
          }
          const msg = err instanceof Error ? err.message : String(err);
          const streamErr = err instanceof AcpProviderStreamError ? err : null;
          if (isCoordinatorStartupFailure(msg)) {
            coordFailedProviders.add(effectiveDispatcherAgent);
            this.globalWarmInjectedProjectIds.clear();
            await this.driver
              .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
              .catch(() => undefined);
            const fallbackProvider = pickFallbackCoordinatorProvider(
              knownProviders,
              effectiveDispatcherAgent,
              coordFailedProviders,
            );
            if (fallbackProvider && coordHop < DEFAULT_MAX_HANDOFF_HOPS) {
              effectiveDispatcherAgent = fallbackProvider;
              effectiveDispatcherModel = "";
              this.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
                providerId: fallbackProvider,
                modelId: null,
                resolvedModelId: null,
                startedAt: Date.now(),
              });
              continue;
            }
            const actionableMsg = formatActionableCoordinatorStartupError({
              primaryProviderId: primaryDispatcherAgent,
              attemptedProviders,
              rawError: msg,
            });
            this.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(actionableMsg.slice(0, 500), Date.now());
            insertGlobalDispatchMessage(this.deps.db, {
              role: "system",
              kind: "error",
              contentMd: `通用总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: { category: "coordinator_startup_failed" },
            });
            return;
          }
          const decision = await evaluateRecoveryDecision({
            key: coordRecoveryKey,
            rateLimitKey: this.quotaCooldowns.buildPoolKey(
              effectiveDispatcherAgent,
              this.extractPoolIdForTarget(
                effectiveDispatcherAgent,
                effectiveDispatcherModel || null,
                msg,
              ),
            ),
            errorMessage: msg,
            tracker: this.recoveryTracker,
            connectivityProbe: this.connectivityProbe,
            maxAutoHealRounds: 0,
            treatRepeatedRateLimitAsCooldown:
              settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
            networkBackoffBaseMs: this.deps.networkBackoffBaseMs,
            networkBackoffMaxMs: this.deps.networkBackoffMaxMs,
            maxNetworkWaitMs: this.deps.maxNetworkWaitMs,
            authReprobeDelaysMs: this.deps.authReprobeDelaysMs,
          });
          const globalFailedModelId =
            effectiveDispatcherModel ||
            runtimeResolvedModel ||
            streamErr?.modelId ||
            (await this.resolveEffectiveModelId(effectiveDispatcherAgent, null));
          const isStreamQuotaError =
            streamErr?.category === "free_quota_exhausted" ||
            streamErr?.category === "quota_exhausted";
          if (decision.action === "wait_network" && streamErr?.category !== "rate_limited") {
            this.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'working', latest_digest = ?, last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(
                "网络中断，通用总控等待恢复后自动继续",
                decision.userMessage.slice(0, 500),
                Date.now(),
              );
            throw new EffectLaterError(decision.delayMs, decision.reason);
          }
          if (decision.action === "failover_quota" || isStreamQuotaError || streamErr?.category === "rate_limited") {
            const isFreeQuota =
              streamErr?.category === "free_quota_exhausted" ||
              isFreeModelQuotaError(msg, globalFailedModelId);
            const poolId = this.extractPoolIdForTarget(
              effectiveDispatcherAgent,
              globalFailedModelId,
              msg,
            );
            this.quotaCooldowns.markPoolExhausted({
              providerId: effectiveDispatcherAgent,
              poolId,
              lastError: msg,
              resetHint: decision.action === "failover_quota" ? decision.resetHint : streamErr?.category ?? null,
              cooldownMs:
                decision.action === "failover_quota"
                  ? decision.suggestedCooldownMs
                  : streamErr?.category === "rate_limited"
                    ? 5 * 60_000
                    : 30 * 60_000,
              source: "runtime_error",
            });
            coordVisitedPools.add(
              this.quotaCooldowns.buildPoolKey(effectiveDispatcherAgent, poolId),
            );
            this.globalWarmInjectedProjectIds.clear();
            await this.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
            const fo =
              !this.globalCoordTurnActed && coordHop < DEFAULT_MAX_HANDOFF_HOPS
                ? await this.resolveFailoverForTarget({
                    currentProviderId: effectiveDispatcherAgent,
                    currentModelId: globalFailedModelId,
                    activity: "dispatch_coordinate",
                    hasImages: promptImages.length > 0,
                    taskType: "design",
                    ticketModelTier: "t2",
                    settings,
                    visitedPools: coordVisitedPools,
                    handoffCount: coordHop,
                  })
                : null;
            if (fo?.switched) {
              const foMode = this.resolveModeForCoordinator(
                effectiveDispatcherAgent,
                fo.providerId,
                fo.modelId,
              );
              this.pendingCoordinatorHandoffContext.set(STUDIO_GLOBAL_COORD_KEY, {
                fromProviderId: effectiveDispatcherAgent,
                fromModelId: globalFailedModelId,
                toProviderId: fo.providerId,
                toModelId: fo.modelId,
                mode: foMode,
                reason: "quota_failover",
              });
              effectiveDispatcherAgent = fo.providerId;
              effectiveDispatcherModel = fo.modelId;
              this.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
                providerId: fo.providerId,
                modelId: fo.modelId,
                resolvedModelId: null,
                startedAt: Date.now(),
              });
              continue;
            }
            const errKind = isFreeQuota
              ? "free_quota_exhausted"
              : streamErr?.category === "rate_limited"
                ? "rate_limited"
                : "quota_exhausted";
            const actionableMsg = formatActionableProviderError({
              kind: errKind,
              errorMessage: msg,
              providerId: effectiveDispatcherAgent,
              modelId: globalFailedModelId,
              failoverDetail: fo?.userMessage ?? null,
            });
            const errCategory = isFreeQuota ? "free_quota_exhausted" : "quota_exhausted";
            this.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(actionableMsg.slice(0, 500), Date.now());
            insertGlobalDispatchMessage(this.deps.db, {
              role: "system",
              kind: "error",
              contentMd: `通用总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: {
                category: errCategory,
                actionHint: "switch_model",
                providerId: effectiveDispatcherAgent,
                failedModelId: globalFailedModelId ?? null,
              },
            });
            return;
          }

          if (decision.action === "fail_terminal" && decision.category === "fatal_auth") {
            const actionableMsg = formatActionableProviderError({
              kind: "fatal_auth",
              errorMessage: msg,
              providerId: effectiveDispatcherAgent,
              modelId: globalFailedModelId,
            });
            this.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(actionableMsg.slice(0, 500), Date.now());
            insertGlobalDispatchMessage(this.deps.db, {
              role: "system",
              kind: "error",
              contentMd: `通用总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: {
                category: "fatal_auth",
                actionHint: "switch_model",
                providerId: effectiveDispatcherAgent,
                failedModelId: globalFailedModelId ?? null,
              },
            });
            return;
          }

          this.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(decision.userMessage.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(this.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${decision.userMessage}`,
            status: "sent",
            payload:
              decision.action === "fail_terminal"
                ? { category: decision.category }
                : {},
          });
          return;
        }
      }
    } finally {
      this.mcpGateway.revokeToken(globalCoordToken);
      const finishedRun = this.activeCoordinatorRuns.get(
        STUDIO_GLOBAL_COORD_KEY,
      );
      this.activeCoordinatorRuns.delete(STUDIO_GLOBAL_COORD_KEY);
      if (finishedRun) {
        this.lastCoordinatorRuntime.set(STUDIO_GLOBAL_COORD_KEY, {
          providerId: finishedRun.providerId,
          modelId: finishedRun.modelId,
        });
      }
      const pendingSwitch = this.pendingCoordinatorSwitches.get(
        STUDIO_GLOBAL_COORD_KEY,
      );
      if (pendingSwitch) {
        this.pendingCoordinatorSwitches.delete(STUDIO_GLOBAL_COORD_KEY);
        await this.finalizePendingCoordinatorSwitch(
          STUDIO_GLOBAL_COORD_KEY,
          pendingSwitch,
        ).catch(() => undefined);
      }
      this.globalCoordTurnActed = false;
      this.globalCoordLiveDigest = null;
      this.globalTurnCreatedDecisionIds = new Set();
      this.isGlobalCoordTurnRunning = false;
      this.activeGlobalCapsuleId = null;
      if (!this.closed) {
        this.syncGlobalThreadState();
        this.deps.onBroadcastStudioDispatchUpdated?.(payload.targetProjectIds ?? []);
      }
    }
  }

  private async handleRouteTurnEffect(payload: {
    projectId: string;
    triggerId: string;
    text: string;
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    isHandback?: boolean;
    fromTicketId?: string;
    reason?: string;
  }): Promise<void> {
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (!this.started) {
      await this.mcpGateway.start();
    }
    const project = this.deps.projectService.requireProjectById(payload.projectId);
    const settings = this.readSettingsSnapshot();
    const threadOverride = this.deps.db
      .prepare(
        "SELECT dispatcher_agent, dispatcher_model FROM project_dispatch_threads WHERE project_id = ?",
      )
      .get(payload.projectId) as
      | { dispatcher_agent: string | null; dispatcher_model: string | null }
      | undefined;
    let effectiveDispatcherAgent =
      threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
    let effectiveDispatcherModel =
      threadOverride?.dispatcher_model?.trim() || settings.dispatcherModel || "";
    const projectRoot = this.resolveProjectRoot(payload.projectId);
    const ticketsBefore = this.engine.listTickets(payload.projectId);
    const isCompletedStatus = (s: TicketStatus): boolean =>
      s === "merged" || s === "failed" || s === "stopped";
    const activeTickets = ticketsBefore.filter((t) => !isCompletedStatus(t.status));
    const completedTickets = ticketsBefore.filter((t) => isCompletedStatus(t.status));

    const activeSummaryLines = activeTickets.map((t) => {
      const previewSource = t.producerVerbatim || t.mandate;
      const mandatePreview =
        previewSource.length > 200
          ? `${previewSource.slice(0, 200)}…`
          : previewSource;
      const kindTag = isParallelResearchTicket(t) ? "research" : "write";
      const depsSuffix =
        t.dependsOn.length > 0 ? ` | deps=[${t.dependsOn.join(",")}]` : "";
      const barrierSuffix =
        t.dependencySpec?.barrier && t.dependencySpec.barrier !== "none"
          ? ` | barrier=${t.dependencySpec.barrier}`
          : "";
      return `- ${t.id} | status=${t.status} | kind=${kindTag} | role=${t.roleLabel}${depsSuffix}${barrierSuffix} | title=${t.title} | mandate=${mandatePreview}`;
    });
    const recentCompletedLines = completedTickets
      .slice(-5)
      .map((t) => `- ${t.id} | status=${t.status} | title=${t.title}`);

    const activeTicketSummary =
      activeSummaryLines.length === 0 && recentCompletedLines.length === 0
        ? "暂无工单"
        : [
            ...(activeSummaryLines.length > 0
              ? activeSummaryLines
              : ["- 暂无活动工单"]),
            ...(recentCompletedLines.length > 0
              ? ["最近已完成工单（仅标题索引）：", ...recentCompletedLines]
              : []),
          ].join("\n");

    const handbackNotice = payload.isHandback
      ? `\n注意：这是工单 ${payload.fromTicketId} 退回的消息（Handback 原因：${payload.reason}）。请勿再将其 attach 回原工单 ${payload.fromTicketId}，请根据情况 accept 新建工单或 ignore。`
      : "";

    const promptImages = this.attachments.listPromptImagesForTriggers(
      payload.projectId,
      [payload.triggerId],
      payload.attachmentIds,
    );
    const attachmentContextBlock =
      promptImages.length > 0
        ? [
            `附带图片（共 ${promptImages.length} 张）：`,
            ...promptImages.map(
              (img) =>
                `- [attachmentId=${img.attachmentId}] ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB)`,
            ),
          ].join("\n")
        : "";
    const attachedQuotes = this.resolveQuotesFromTrigger(
      "project",
      payload.triggerId,
      payload.quotes,
    );
    const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
      channel: "coordinator",
    });
    const messageBodyForPrompt =
      payload.text.trim() ||
      (attachedQuotes.length > 0
        ? deriveEffectiveTextWithQuotes("", attachedQuotes)
        : promptImages.length > 0
          ? "（制作人仅发送了图片附件，无附加文字）"
          : "");

    const buildCoordinatorPromptForCurrent = (): string => {
      const liveOutputLanguage = this.readSettingsSnapshot().outputLanguage;
      const isWarmSession =
        this.driver.hasWarmCoordinator?.(
          payload.projectId,
          effectiveDispatcherAgent,
          effectiveDispatcherModel || null,
        ) ?? false;

      if (isWarmSession) {
        return [
          `[triggerId=${payload.triggerId}] 增量调度消息：`,
          messageBodyForPrompt,
          quotesContextBlock,
          attachmentContextBlock,
          handbackNotice,
          "",
          "当前项目工单摘要：",
          activeTicketSummary,
          "",
          "请直接调用 `coord_route`（可附带 `replyText` 一步回复；存在前置等待或发版汇聚需求时必须在 `dependsOn` / `dependsOnKeys` / `dependencySpec.barrier='snapshot_active'` 声明，或用 `kind: 'update_deps'` 调整依赖） / `coord_ask_user` / `coord_reply`（在 OpenCode `execute` 中直接调用 `tools[\"gs-coordinator\"].<tool>`，无需先 `tools.search`；调用回复类工具后请立即结束回合；若消息为【报告批注转任务】，请严格遵循制作人的拆单偏好在一次 `coord_route` 中拆分为 1 个或多个独立隔离工单并完整保留批注原话）；遵守既有角色边界红线（严禁产出技术方案，方案交由 Worker 自主设计）与工单目标保真规范（系统自动锚定制作人原话逐字原文，严禁 `verbatim_tampered` 或 `contradictory_negation`）。",
          "",
          buildOutputLanguageReminder(liveOutputLanguage),
        ]
          .filter(Boolean)
          .join("\n");
      }

      const constraintsExcerpt = readConstraintsReadOnly(projectRoot);
      const stateDigestExcerpt = readLedgerExcerptReadOnly(
        projectRoot,
        "STATE_DIGEST.md",
        1200,
      );
      const handoffBrief = this.pendingCoordinatorHandoffContext.get(
        payload.projectId,
      );
      const recentProjectMessages = this.loadRecentCoordinatorMessages(
        "project",
        payload.projectId,
        30,
      );
      const contextHistoryBlock = handoffBrief
        ? buildCoordinatorHandoffContext({
            scope: "project",
            messages: recentProjectMessages,
            fromProviderId: handoffBrief.fromProviderId,
            fromModelId: handoffBrief.fromModelId,
            toProviderId: effectiveDispatcherAgent,
            toModelId: effectiveDispatcherModel || null,
            mode: handoffBrief.mode,
            reason: handoffBrief.reason,
            excludeMessageId: payload.triggerId,
            outputLanguage: liveOutputLanguage,
          }).markdown
        : buildCoordinatorHistoryContext({
            scope: "project",
            messages: recentProjectMessages,
            excludeMessageId: payload.triggerId,
            outputLanguage: liveOutputLanguage,
          }).markdown;
      return [
        `你是项目「${project.name}」（engine=${project.engineType}）的 Superintend 任务总控调度器。`,
        `你的唯一职责是「调度分配与信息中转」：不产出任何技术方案、架构设计或实现决策；所有方案与技术决策完全归属下游 Worker 工单内部解决。`,
        `你已被配置为工具沙箱模式：禁止读取源码或执行命令行，请仅使用 \`coord_*\` MCP 工具完成调度。`,
        "",
        buildOutputLanguageDirective(liveOutputLanguage, "coordinator"),
        "",
        `[triggerId=${payload.triggerId}]`,
        `用户/退回消息：`,
        messageBodyForPrompt,
        quotesContextBlock,
        attachmentContextBlock,
        handbackNotice,
        contextHistoryBlock,
        "",
        "当前项目工单摘要：",
        activeTicketSummary,
        ...(constraintsExcerpt
          ? ["", "项目硬约束摘要：", constraintsExcerpt]
          : []),
        ...(stateDigestExcerpt
          ? ["", "项目现状摘要：", stateDigestExcerpt]
          : []),
        "",
        "角色边界红线（系统将对 coord_route / coord_reply / coord_ask_user / coord_note 执行硬校验拦截）：",
        ...COORDINATOR_ROLE_BOUNDARY_RULES.allowed.map(
          (line) => `- [允许] ${line}`,
        ),
        ...COORDINATOR_ROLE_BOUNDARY_RULES.forbidden.map(
          (line) => `- [严禁] ${line}`,
        ),
        `- [例外澄清] ${COORDINATOR_ROLE_BOUNDARY_RULES.exceptionClarification}`,
        "",
        "工单目标保真规范（系统自动锚定制作人逐字原文，并执行 `verbatim_tampered` / `contradictory_negation` 结构性拦截）：",
        ...MANDATE_FIDELITY_PROMPT_RULES.map((line) => `- [保真] ${line}`),
        "",
        "前置依赖调度规则（系统将执行 `DEPENDENCY_INTENT_UNBOUND` 防漏拦截与环检测）：",
        ...DEPENDENCY_SCHEDULING_PROMPT_RULES.map((line) => `- [依赖] ${line}`),
        "",
        "OpenCode Code-Mode (`execute`) 直调速查（请直接调用，禁止先 `tools.search`）：",
        '- 派单/并入/改依赖/终止并一步回复：`await tools["gs-coordinator"].coord_route({ decisions: [{ kind: "accept"|"attach"|"update_deps"|"stop"|"ignore", triggerId, title?, mandate?, roleLabel?, taskType?, requiredTags?, difficulty?, localKey?, dependsOn?, dependsOnKeys?, dependencySpec?, addDependsOn?, removeDependsOn?, detachBarrier?, ticketId?, note?, reason? }], replyText? })`',
        '- 纯状态/说明回复：`await tools["gs-coordinator"].coord_reply({ text })`',
        '- 反问确认卡：`await tools["gs-coordinator"].coord_ask_user({ question, options? })`',
        '- 查工单明细：`await tools["gs-coordinator"].coord_list_tickets({})`',
        "",
        "调度准则：",
        "1. 若需求明确针对某个在跑工单的修改/补充/修复，使用 `coord_route` (`kind='attach'`)，note 仅转述制作人诉求与硬约束；",
        `2. 禁止因话题同属一个大概领域就强行合并独立需求——独立功能请 \`coord_route\` (\`kind='accept'\`) 新开隔离工单；撰写 \`mandate\` 时仅复述制作人诉求、已拍板决定、硬约束与验收要求，并写明「具体技术方案由 Worker 自主设计」，严禁附带总控自己的技术解读、拓扑图或实现步骤；派单时可填写 \`taskType\`（\`design / coding / frontend_ui / art_audio / qa_verify / docs_ops / integration\`）以及可选 \`requiredTags\`（核心能力列：\`${MATRIX_CORE_CAPABILITIES.join(" / ")}\`${(() => {
          const custom = this.readSettingsSnapshot().modelPool.customTags.map((t) => `${t.id}(${t.label})`);
          return custom.length > 0 ? `；自定义：${custom.join(" / ")}` : "";
        })()}）与 \`difficulty\`（\`low / medium / high\`），除非制作人明确点名指定某个已选 CLI 或模型，否则请留空 \`providerId\`/\`modelId\`，交由工作室能力矩阵自动调度；`,
        "3. 若制作人诉求缺失关键信息或需拍板业务/硬约束，调用 `coord_ask_user`（禁止替 Worker 预拟技术方案选项）；",
        "4. 调用 `coord_route` 时可直接填写可选 `replyText` 一步回复制作人（省去额外一轮 `coord_reply`），否则仅在纯说明/进度转呈时调用 `coord_reply`，严禁夹带任何方案思路、架构概述或未经工单验证的方案预告；",
        "5. 调用带 `replyText` 的 `coord_route`、`coord_reply` 或 `coord_ask_user` 成功后，结果已立即送达制作人，请立即结束本回合，勿再输出多余文本；",
        "6. 若收到【报告批注转任务】调度消息，请严格遵循其中的拆单偏好（合为单任务 / 拆分多任务 / 智能拆分）在一次 `coord_route` 调用的 `decisions` 中派发 1 个或多个独立隔离工单（或并入仍在跑的相关工单），每张工单 `mandate` 必须完整保留对应批注原话、来源报告引用及「具体技术方案由 Worker 自主设计」授权。",
      ]
        .filter(Boolean)
        .join("\n");
    };

    const coordToken = this.mcpGateway.issueToken({
      role: "coordinator",
      projectId: payload.projectId,
    });
    const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(coordToken);

    this.activeCoordTurns.add(payload.projectId);
    this.activeCoordinatorRuns.set(payload.projectId, {
      providerId: effectiveDispatcherAgent,
      modelId: effectiveDispatcherModel || null,
      resolvedModelId: null,
      startedAt: Date.now(),
    });
    this.coordTurnActedProjects.delete(payload.projectId);
    this.projectCoordLiveDigest.set(payload.projectId, "总控已接管，正在分析需求与规划任务");
    this.turnCreatedDecisionIds.set(payload.projectId, new Set());
    this.syncProjectThreadState(payload.projectId);
    this.deps.onBroadcastDispatchUpdated?.(payload.projectId);
    const coordRecoveryKey = `coord:${payload.projectId}`;
    const coordVisitedPools = new Set<string>();
    const coordFailedProviders = new Set<string>();
    const attemptedProviders: string[] = [];
    const primaryDispatcherAgent = effectiveDispatcherAgent;
    let retriedAfterToolError = false;

    try {
      for (let coordHop = 0; coordHop <= DEFAULT_MAX_HANDOFF_HOPS; coordHop++) {
        // Proactive quota & capability check on coordinator subscription pool before launching
        const effectiveCheckModel = await this.resolveEffectiveModelId(
          effectiveDispatcherAgent,
          effectiveDispatcherModel || null,
        );
        if (!this.driver.getCachedProviders?.() && !this.lastKnownProviders) {
          this.lastKnownProviders = await this.driver.listProviders(false).catch(() => []);
        }
        const knownProviders =
          this.driver.getCachedProviders?.() ?? this.lastKnownProviders ?? [];
        const configuredProvider = knownProviders.find(
          (p) => p.id === effectiveDispatcherAgent,
        );
        if (configuredProvider && configuredProvider.available === false) {
          coordFailedProviders.add(effectiveDispatcherAgent);
          const preFallback = pickFallbackCoordinatorProvider(
            knownProviders,
            effectiveDispatcherAgent,
            coordFailedProviders,
          );
          if (preFallback) {
            const prevAgent = effectiveDispatcherAgent;
            await this.driver
              .invalidateCoordinator?.(payload.projectId)
              .catch(() => undefined);
            recordExecutionEvent(this.deps.db, {
              projectId: payload.projectId,
              kind: "worker_retry",
              fromNodeId: "coordinator",
              toNodeId: "coordinator",
              actorRole: "总控",
              agentId: preFallback,
              modelId: null,
              effectiveModelLabel: "默认模型",
              title: "默认总控 CLI 不可用，自动切换",
              detailMd: `${prevAgent} -> ${preFallback}`,
              status: "running",
            });
            effectiveDispatcherAgent = preFallback;
            effectiveDispatcherModel = "";
            this.activeCoordinatorRuns.set(payload.projectId, {
              providerId: preFallback,
              modelId: null,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
          }
        }
        if (!attemptedProviders.includes(effectiveDispatcherAgent)) {
          attemptedProviders.push(effectiveDispatcherAgent);
        }
        if (promptImages.length > 0 && coordHop === 0) {
          const imgCheck = await this.resolveCapabilityDispatch({
            settings,
            request: {
              activity: "dispatch_coordinate",
              phase: "initial",
              contextHints: {
                hasImages: true,
                explicitOverride: {
                  providerId: effectiveDispatcherAgent,
                  modelId: effectiveCheckModel ?? "",
                },
              },
              strictExplicitOverride: true,
              visitedPools: coordVisitedPools,
            },
          });
          if (!imgCheck.resolved) {
            const fo = await this.resolveFailoverForTarget({
              currentProviderId: effectiveDispatcherAgent,
              currentModelId: effectiveCheckModel,
              activity: "dispatch_coordinate",
              hasImages: true,
              taskType: "design",
              ticketModelTier: "t2",
              settings,
              visitedPools: coordVisitedPools,
              handoffCount: coordHop,
            });
            if (!fo.switched) {
              this.deps.db
                .prepare(
                  "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
                )
                .run(fo.userMessage.slice(0, 500), Date.now(), payload.projectId);
              this.insertDispatchMessage(payload.projectId, {
                role: "system",
                kind: "error",
                contentMd: `总控调度异常：${fo.userMessage}`,
                status: "sent",
                payload: {
                  category: "missing_vision_capability",
                  dispatchDecision: fo.dispatchDecision ?? null,
                },
              });
              return;
            }
            await this.driver.invalidateCoordinator?.(payload.projectId).catch(() => undefined);
            recordExecutionEvent(this.deps.db, {
              projectId: payload.projectId,
              kind: "worker_retry",
              fromNodeId: "coordinator",
              toNodeId: "coordinator",
              actorRole: "总控",
              agentId: fo.providerId,
              modelId: fo.modelId,
              effectiveModelLabel: fo.modelId,
              modelTier: fo.modelTier,
              title: "总控附带图片自动切至视觉模型",
              detailMd: `${effectiveDispatcherAgent}${effectiveCheckModel ? ` / ${effectiveCheckModel}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
              status: "running",
              ...(fo.dispatchDecision
                ? { payload: { dispatchDecision: fo.dispatchDecision } }
                : {}),
            });
            effectiveDispatcherAgent = fo.providerId;
            effectiveDispatcherModel = fo.modelId;
          }
        }
        const proactiveCoordCooldown = await this.getPoolCooldownForTarget(
          effectiveDispatcherAgent,
          effectiveCheckModel,
          settings,
        );
        if (proactiveCoordCooldown) {
          const curPoolKey = this.quotaCooldowns.buildPoolKey(
            effectiveDispatcherAgent,
            this.extractPoolIdForTarget(
              effectiveDispatcherAgent,
              effectiveCheckModel,
            ),
          );
          coordVisitedPools.add(curPoolKey);
          const fo = await this.resolveFailoverForTarget({
            currentProviderId: effectiveDispatcherAgent,
            currentModelId: effectiveCheckModel,
            activity: "dispatch_coordinate",
            hasImages: promptImages.length > 0,
            taskType: "design",
            ticketModelTier: "t2",
            settings,
            visitedPools: coordVisitedPools,
            handoffCount: coordHop,
          });
          if (!fo.switched) {
            this.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(fo.userMessage.slice(0, 500), Date.now(), payload.projectId);
            this.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "error",
              contentMd: `总控调度异常：${fo.userMessage}`,
              status: "sent",
              payload: { category: "quota_exhausted" },
            });
            return;
          }
          await this.driver.invalidateCoordinator?.(payload.projectId).catch(() => undefined);
          recordExecutionEvent(this.deps.db, {
            projectId: payload.projectId,
            kind: "worker_retry",
            fromNodeId: "coordinator",
            toNodeId: "coordinator",
            actorRole: "总控",
            agentId: fo.providerId,
            modelId: fo.modelId,
            effectiveModelLabel: fo.modelId,
            modelTier: fo.modelTier,
            title: "总控避开冷却池自动切换",
            detailMd: `${effectiveDispatcherAgent}${effectiveCheckModel ? ` / ${effectiveCheckModel}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
            status: "running",
          });
          effectiveDispatcherAgent = fo.providerId;
          effectiveDispatcherModel = fo.modelId;
        }

    const orgAppendix =
      this.orgHooks?.getCoordinatorPromptAppendix?.(payload.projectId) ?? null;
    const prompt = [
      buildCoordinatorPromptForCurrent(),
      ...(orgAppendix ? ["", orgAppendix] : []),
    ].join("\n");
        const planStartEventId = recordExecutionEvent(this.deps.db, {
          projectId: payload.projectId,
          kind: "coordinator_plan_start",
          fromNodeId: "user",
          toNodeId: "coordinator",
          actorRole: "总控",
          agentId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || null,
          effectiveModelLabel: effectiveDispatcherModel || "默认模型",
          title: "总控开始评估路由",
          detailMd: payload.text.slice(0, 240),
          status: "running",
        });

        let runtimeResolvedCoordModel: string | null = null;
        let sawToolError = false;
        try {
          if (
            this.recoveryTracker.get(coordRecoveryKey)?.state ===
            "waiting_network"
          ) {
            const preProbe = await this.connectivityProbe.check();
            if (!preProbe.reachable) {
              throw new Error(
                `network error: ${preProbe.detail ?? "connectivity probe unreachable"}`,
              );
            }
          }
          const handle = await this.driver.startCoordinatorTurn({
            projectId: payload.projectId,
            providerId: effectiveDispatcherAgent,
            modelId: effectiveDispatcherModel || null,
            modelEffort:
              threadOverride?.dispatcher_agent?.trim() ||
              threadOverride?.dispatcher_model?.trim()
                ? null
                : settings.dispatcherEffort || null,
            prompt,
            ...(promptImages.length > 0 ? { images: promptImages } : {}),
            mcpToken: coordToken,
            mcpHttpUrl,
            onModelResolved: (m) => {
              runtimeResolvedCoordModel = m;
              const runState = this.activeCoordinatorRuns.get(
                payload.projectId,
              );
              if (runState) {
                runState.resolvedModelId = m;
              }
              if (!effectiveDispatcherModel && m) {
                try {
                  this.deps.db
                    .prepare(
                      "UPDATE dispatch_execution_events SET model_id = ?, effective_model_label = ? WHERE id = ?",
                    )
                    .run(m, m, planStartEventId);
                } catch {}
              }
              this.syncProjectThreadState(payload.projectId);
              this.deps.onBroadcastDispatchUpdated?.(payload.projectId);
            },
            onUpdate: (ev) => {
              if (isCoordinatorToolErrorUpdate(ev)) {
                sawToolError = true;
              }
              if (this.closed || this.coordTurnActedProjects.has(payload.projectId)) {
                return;
              }
              const nextDigest = describeCoordinatorLiveUpdate(ev, "project");
              if (
                nextDigest &&
                nextDigest !== this.projectCoordLiveDigest.get(payload.projectId)
              ) {
                this.projectCoordLiveDigest.set(payload.projectId, nextDigest);
                this.syncProjectThreadState(payload.projectId);
                this.deps.onBroadcastDispatchUpdated?.(payload.projectId);
              }
            },
          });
          this.pendingCoordinatorHandoffContext.delete(payload.projectId);
          this.recoveryTracker.clear(coordRecoveryKey);

          if (
            !this.coordTurnActedProjects.has(payload.projectId) &&
            sawToolError &&
            !retriedAfterToolError
          ) {
            retriedAfterToolError = true;
            this.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'done', detail_md = '工具调用异常，已重建总控会话重试' WHERE id = ?",
              )
              .run(planStartEventId);
            await this.driver
              .invalidateCoordinator?.(payload.projectId)
              .catch(() => undefined);
            continue;
          }

          this.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'done' WHERE id = ?",
            )
            .run(planStartEventId);

          const ticketsAfter = this.engine.listTickets(payload.projectId);
          recordExecutionEvent(this.deps.db, {
            projectId: payload.projectId,
            capsuleMessageId:
              this.activeCapsuleByProject.get(payload.projectId) ?? null,
            kind: "coordinator_plan_done",
            fromNodeId: "coordinator",
            toNodeId: "coordinator",
            actorRole: "总控",
            agentId: effectiveDispatcherAgent,
            modelId: effectiveDispatcherModel || runtimeResolvedCoordModel || null,
            effectiveModelLabel:
              effectiveDispatcherModel || runtimeResolvedCoordModel || "默认模型",
            title: "总控完成本轮调度",
            detailMd: `工单数：${ticketsBefore.length} -> ${ticketsAfter.length}`,
            status: "done",
          });

          const latestMsg = this.deps.db
            .prepare(
              "SELECT kind FROM dispatch_messages WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            )
            .get(payload.projectId) as { kind: string } | undefined;
          if (
            !this.coordTurnActedProjects.has(payload.projectId) &&
            handle.text.trim() &&
            latestMsg?.kind !== "decision_card"
          ) {
            const rawFallbackText = handle.text.trim();
            const fallbackAudit = auditCoordinatorBoundary({
              channel: "coord_raw_fallback",
              text: rawFallbackText,
            });
            if (fallbackAudit.allowed) {
              supersedePendingDecisionCards(this.deps.db, payload.projectId, {
                onlyCoordinatorCards: true,
                excludeMessageIds: this.turnCreatedDecisionIds.get(
                  payload.projectId,
                ),
                reason: "已由后续对话处理",
              });
              this.insertDispatchMessage(payload.projectId, {
                role: "dispatcher",
                kind: "text",
                contentMd: rawFallbackText,
                status: "sent",
                payload: {},
              });
            } else {
              this.insertDispatchMessage(payload.projectId, {
                role: "system",
                kind: "text",
                contentMd:
                  "已拦截总控越界原始回复（包含非调度类方案/架构预览，未向对话流输出）。请继续说明调度目标或发送 /status 查看工单状态。",
                status: "sent",
                payload: {
                  boundaryBlocked: true,
                  channel: "coord_raw_fallback",
                  violations: fallbackAudit.violations,
                },
              });
            }
          }
          if (!this.coordTurnActedProjects.has(payload.projectId)) {
            await this.driver
              .invalidateCoordinator?.(payload.projectId)
              .catch(() => undefined);
          }
          return;
        } catch (err) {
          if (err instanceof EffectShutdownAbortError || this.closed) {
            try {
              this.deps.db
                .prepare(
                  "UPDATE dispatch_execution_events SET status = 'queued', detail_md = '服务重启中，已保留现场等待自动继续' WHERE id = ?",
                )
                .run(planStartEventId);
            } catch {}
            throw err instanceof EffectShutdownAbortError
              ? err
              : new EffectShutdownAbortError("Server shutting down");
          }
          const msg = err instanceof Error ? err.message : String(err);
          const streamErr = err instanceof AcpProviderStreamError ? err : null;
          if (isCoordinatorStartupFailure(msg)) {
            coordFailedProviders.add(effectiveDispatcherAgent);
            await this.driver
              .invalidateCoordinator?.(payload.projectId)
              .catch(() => undefined);
            const fallbackProvider = pickFallbackCoordinatorProvider(
              knownProviders,
              effectiveDispatcherAgent,
              coordFailedProviders,
            );
            if (fallbackProvider && coordHop < DEFAULT_MAX_HANDOFF_HOPS) {
              const prevAgent = effectiveDispatcherAgent;
              this.deps.db
                .prepare(
                  "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
                )
                .run(msg.slice(0, 240), planStartEventId);
              recordExecutionEvent(this.deps.db, {
                projectId: payload.projectId,
                kind: "coordinator_handoff",
                fromNodeId: "coordinator",
                toNodeId: "coordinator",
                actorRole: "总控",
                agentId: fallbackProvider,
                modelId: null,
                effectiveModelLabel: "默认模型",
                title: "总控启动失败自动切换备选 CLI",
                detailMd: `${prevAgent} -> ${fallbackProvider}（原因：${msg.slice(0, 140)}）`,
                status: "running",
              });
              effectiveDispatcherAgent = fallbackProvider;
              effectiveDispatcherModel = "";
              this.activeCoordinatorRuns.set(payload.projectId, {
                providerId: fallbackProvider,
                modelId: null,
                resolvedModelId: null,
                startedAt: Date.now(),
              });
              continue;
            }
            const actionableMsg = formatActionableCoordinatorStartupError({
              primaryProviderId: primaryDispatcherAgent,
              attemptedProviders,
              rawError: msg,
            });
            this.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
              )
              .run(actionableMsg.slice(0, 240), planStartEventId);
            this.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
            this.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "error",
              contentMd: `总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: { category: "coordinator_startup_failed" },
            });
            return;
          }
          const decision = await evaluateRecoveryDecision({
            key: coordRecoveryKey,
            rateLimitKey: this.quotaCooldowns.buildPoolKey(
              effectiveDispatcherAgent,
              this.extractPoolIdForTarget(
                effectiveDispatcherAgent,
                effectiveDispatcherModel || null,
                msg,
              ),
            ),
            errorMessage: msg,
            tracker: this.recoveryTracker,
            connectivityProbe: this.connectivityProbe,
            maxAutoHealRounds: 0,
            treatRepeatedRateLimitAsCooldown:
              settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
            networkBackoffBaseMs: this.deps.networkBackoffBaseMs,
            networkBackoffMaxMs: this.deps.networkBackoffMaxMs,
            maxNetworkWaitMs: this.deps.maxNetworkWaitMs,
            authReprobeDelaysMs: this.deps.authReprobeDelaysMs,
          });
          const coordFailedModelId =
            effectiveDispatcherModel ||
            runtimeResolvedCoordModel ||
            streamErr?.modelId ||
            (await this.resolveEffectiveModelId(effectiveDispatcherAgent, null));
          const isCoordStreamQuota =
            streamErr?.category === "free_quota_exhausted" ||
            streamErr?.category === "quota_exhausted";
          if (decision.action === "wait_network" && streamErr?.category !== "rate_limited") {
            this.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'queued', detail_md = ? WHERE id = ?",
              )
              .run(decision.userMessage.slice(0, 240), planStartEventId);
            this.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'working', latest_digest = ?, last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(
                "网络中断，总控等待恢复后自动继续调度",
                decision.userMessage.slice(0, 500),
                Date.now(),
                payload.projectId,
              );
            throw new EffectLaterError(decision.delayMs, decision.reason);
          }

          if (decision.action === "failover_quota" || isCoordStreamQuota || streamErr?.category === "rate_limited") {
            const isFreeQuota =
              streamErr?.category === "free_quota_exhausted" ||
              isFreeModelQuotaError(msg, coordFailedModelId);
            const poolId = this.extractPoolIdForTarget(
              effectiveDispatcherAgent,
              coordFailedModelId,
              msg,
            );
            this.quotaCooldowns.markPoolExhausted({
              providerId: effectiveDispatcherAgent,
              poolId,
              lastError: msg,
              resetHint: decision.action === "failover_quota" ? decision.resetHint : streamErr?.category ?? null,
              cooldownMs:
                decision.action === "failover_quota"
                  ? decision.suggestedCooldownMs
                  : streamErr?.category === "rate_limited"
                    ? 5 * 60_000
                    : 30 * 60_000,
              source: "runtime_error",
            });
            coordVisitedPools.add(
              this.quotaCooldowns.buildPoolKey(effectiveDispatcherAgent, poolId),
            );
            await this.driver
              .invalidateCoordinator?.(payload.projectId)
              .catch(() => undefined);

            const hasActed = this.coordTurnActedProjects.has(payload.projectId);
            const fo =
              !hasActed && coordHop < DEFAULT_MAX_HANDOFF_HOPS
                ? await this.resolveFailoverForTarget({
                    currentProviderId: effectiveDispatcherAgent,
                    currentModelId: coordFailedModelId,
                    activity: "dispatch_coordinate",
                    hasImages: promptImages.length > 0,
                    taskType: "design",
                    ticketModelTier: "t2",
                    settings,
                    visitedPools: coordVisitedPools,
                    handoffCount: coordHop,
                  })
                : null;
            this.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
              )
              .run(decision.userMessage.slice(0, 240), planStartEventId);

            if (fo?.switched) {
              const foMode = this.resolveModeForCoordinator(
                effectiveDispatcherAgent,
                fo.providerId,
                fo.modelId,
              );
              this.pendingCoordinatorHandoffContext.set(payload.projectId, {
                fromProviderId: effectiveDispatcherAgent,
                fromModelId: coordFailedModelId,
                toProviderId: fo.providerId,
                toModelId: fo.modelId,
                mode: foMode,
                reason: "quota_failover",
              });
              recordExecutionEvent(this.deps.db, {
                projectId: payload.projectId,
                kind: "coordinator_handoff",
                fromNodeId: "coordinator",
                toNodeId: "coordinator",
                actorRole: "总控",
                agentId: fo.providerId,
                modelId: fo.modelId,
                effectiveModelLabel: fo.modelId,
                modelTier: fo.modelTier,
                title: "总控额度上限自动切换",
                detailMd: `${effectiveDispatcherAgent}${coordFailedModelId ? ` / ${coordFailedModelId}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
                status: "done",
              });
              effectiveDispatcherAgent = fo.providerId;
              effectiveDispatcherModel = fo.modelId;
              this.activeCoordinatorRuns.set(payload.projectId, {
                providerId: fo.providerId,
                modelId: fo.modelId,
                resolvedModelId: null,
                startedAt: Date.now(),
              });
              continue;
            }

            const errKind = isFreeQuota
              ? "free_quota_exhausted"
              : streamErr?.category === "rate_limited"
                ? "rate_limited"
                : "quota_exhausted";
            const actionableMsg = formatActionableProviderError({
              kind: errKind,
              errorMessage: msg,
              providerId: effectiveDispatcherAgent,
              modelId: coordFailedModelId,
              failoverDetail: fo?.userMessage ?? null,
            });
            const errCategory = isFreeQuota ? "free_quota_exhausted" : "quota_exhausted";
            this.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
            this.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "error",
              contentMd: `总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: {
                category: errCategory,
                actionHint: "switch_model",
                providerId: effectiveDispatcherAgent,
                failedModelId: coordFailedModelId ?? null,
              },
            });
            return;
          }

          if (decision.action === "fail_terminal" && decision.category === "fatal_auth") {
            const actionableMsg = formatActionableProviderError({
              kind: "fatal_auth",
              errorMessage: msg,
              providerId: effectiveDispatcherAgent,
              modelId: coordFailedModelId,
            });
            this.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
              )
              .run(actionableMsg.slice(0, 240), planStartEventId);
            this.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
            this.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "error",
              contentMd: `总控调度异常：${actionableMsg}`,
              status: "sent",
              payload: {
                category: "fatal_auth",
                actionHint: "switch_model",
                providerId: effectiveDispatcherAgent,
                failedModelId: coordFailedModelId ?? null,
              },
            });
            return;
          }

          this.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'failed' WHERE id = ?",
            )
            .run(planStartEventId);
          this.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(
              decision.userMessage.slice(0, 500),
              Date.now(),
              payload.projectId,
            );
          this.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${decision.userMessage}`,
            status: "sent",
            payload:
              decision.action === "fail_terminal"
                ? { category: decision.category }
                : {},
          });
          return;
        }
      }
    } finally {
      this.mcpGateway.revokeToken(coordToken);
      const finishedRun = this.activeCoordinatorRuns.get(payload.projectId);
      this.activeCoordinatorRuns.delete(payload.projectId);
      if (finishedRun) {
        this.lastCoordinatorRuntime.set(payload.projectId, {
          providerId: finishedRun.providerId,
          modelId: finishedRun.modelId,
        });
      }
      const capsuleForAudit =
        this.activeCapsuleByProject.get(payload.projectId) ?? null;
      const pendingSwitch = this.pendingCoordinatorSwitches.get(
        payload.projectId,
      );
      if (pendingSwitch) {
        this.pendingCoordinatorSwitches.delete(payload.projectId);
        await this.finalizePendingCoordinatorSwitch(
          payload.projectId,
          pendingSwitch,
          capsuleForAudit,
        ).catch(() => undefined);
      }
      this.coordTurnActedProjects.delete(payload.projectId);
      this.projectCoordLiveDigest.delete(payload.projectId);
      this.turnCreatedDecisionIds.delete(payload.projectId);
      this.activeCoordTurns.delete(payload.projectId);
      this.activeCapsuleByProject.delete(payload.projectId);
      if (!this.closed) {
        this.syncProjectThreadState(payload.projectId);
        this.deps.onBroadcastDispatchUpdated?.(payload.projectId);
      }
    }
  }

  private resolveEditableExplorePlanId(
    projectId: string,
    preferredPlanId?: string | null,
  ): string | null {
    const candidates = [
      preferredPlanId,
      this.activeExplorePlanIdsByProject.get(projectId),
      this.harness.getActivePlanForProject(projectId)?.id,
    ];
    for (const cid of candidates) {
      const clean = cid?.trim();
      if (!clean) continue;
      const existing = this.harness.getPlan(clean);
      if (
        existing &&
        existing.projectId === projectId &&
        !isExplorePlanConverted(existing) &&
        this.harness.listExpandedTicketIdsFromDb(existing.id).length === 0
      ) {
        return existing.id;
      }
    }
    return null;
  }

  private buildCreativeReportCardPayload(
    projectId: string,
    plan: ExplorePlan,
    revisingOverride?: boolean,
  ): CreativeReportCardPayload {
    const openAnnotationCount =
      this.reportAnnotations.countOpenAnnotationsForTarget(
        projectId,
        "explore_plan",
        plan.id,
      );
    const revising =
      revisingOverride ??
      (plan.revising ||
        this.activeExplorePlanIdsByProject.get(projectId) === plan.id);
    const rawExcerpt =
      plan.summary.trim() ||
      plan.proposalMd
        .replace(/^#+\s*/gm, "")
        .replace(/\s+/g, " ")
        .trim();
    const latestChangeSummary =
      plan.revisions[plan.revisions.length - 1]?.summary ?? "";
    const openQuestionCount = plan.openQuestions.filter((q) => !q.resolved).length;
    return {
      planId: plan.id,
      title: plan.title,
      status: isExplorePlanConverted(plan) ? "expanded" : plan.status,
      lane: plan.lane,
      revision: plan.revision,
      revising,
      summaryExcerpt: rawExcerpt.slice(0, 180),
      latestChangeSummary: latestChangeSummary.slice(0, 180),
      openQuestionCount,
      openAnnotationCount,
      taskCount: plan.tasks.length,
      expandedTicketIds: plan.expandedTicketIds,
      updatedAt: plan.updatedAt,
    };
  }

  private upsertCreativeReportAnchorMessage(
    projectId: string,
    plan: ExplorePlan,
    opts?: { revising?: boolean },
  ): string {
    const card = this.buildCreativeReportCardPayload(
      projectId,
      plan,
      opts?.revising,
    );
    const contentMd = isExplorePlanConverted(plan)
      ? `创意报告已定稿并转为 ${plan.expandedTicketIds.length} 个执行工单：《${plan.title}》`
      : card.revising
        ? `正在整理创意报告 v${plan.revision}：《${plan.title}》`
        : `创意报告 v${plan.revision} 已就绪：《${plan.title}》`;

    let existingRow: { id: string; payload_json: string } | undefined;
    if (plan.anchorMessageId) {
      existingRow = this.deps.db
        .prepare(
          `SELECT id, payload_json FROM dispatch_messages WHERE id = ? AND project_id = ? LIMIT 1`,
        )
        .get(plan.anchorMessageId, projectId) as
        | { id: string; payload_json: string }
        | undefined;
    }
    if (!existingRow) {
      existingRow = this.deps.db
        .prepare(
          `SELECT id, payload_json FROM dispatch_messages
           WHERE project_id = ? AND role = 'dispatcher'
             AND json_extract(payload_json, '$.creativeReportCard.planId') = ?
           ORDER BY created_at ASC LIMIT 1`,
        )
        .get(projectId, plan.id) as
        | { id: string; payload_json: string }
        | undefined;
    }

    if (existingRow) {
      let prevPayload: Record<string, unknown> = {};
      try {
        prevPayload = JSON.parse(existingRow.payload_json) as Record<string, unknown>;
      } catch {
        prevPayload = {};
      }
      const nextPayload = {
        ...prevPayload,
        exploreTurn: true,
        creativeReportCard: card,
      };
      this.deps.db
        .prepare(
          `UPDATE dispatch_messages
           SET content_md = ?, payload_json = ?
           WHERE id = ?`,
        )
        .run(contentMd, JSON.stringify(nextPayload), existingRow.id);
      if (plan.anchorMessageId !== existingRow.id) {
        this.harness.setPlanAnchorMessageId(plan.id, existingRow.id);
      }
      return existingRow.id;
    }

    const msgId = this.insertDispatchMessage(projectId, {
      role: "dispatcher",
      kind: "text",
      contentMd,
      status: "sent",
      payload: {
        exploreTurn: true,
        creativeReportCard: card,
      },
    });
    this.harness.setPlanAnchorMessageId(plan.id, msgId);
    return msgId;
  }

  syncCreativeReportAnchor(projectId: string, plan: ExplorePlan): void {
    this.upsertCreativeReportAnchorMessage(projectId, plan);
  }

  private async handleExploreTurnEffect(payload: {
    projectId: string;
    triggerId: string;
    text: string;
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    lane?: IntentLane;
    planId?: string;
    isRevision?: boolean;
    submittedAnnotationIds?: string[];
    producerNote?: string;
    questionAnswers?: Array<{
      questionId: string;
      question: string;
      answer: string;
    }>;
  }): Promise<void> {
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (!this.started) {
      await this.mcpGateway.start();
    }
    const project = this.deps.projectService.requireProjectById(payload.projectId);
    const settings = this.readSettingsSnapshot();
    const projectRoot = this.resolveProjectRoot(payload.projectId);
    const cwd =
      projectRoot ??
      resolveUnboundProjectScratchDir(this.deps.config.dataDir, payload.projectId);
    const providers = await this.driver.listProviders(false).catch(() => []);

    const promptImages = this.attachments.listPromptImagesForTriggers(
      payload.projectId,
      [payload.triggerId],
      payload.attachmentIds,
    );
    const explorerTargetDecision = await this.resolveCapabilityDispatch({
      settings,
      request: {
        activity: "explore_decide",
        ...(settings.dispatchSchemaVersion === 3
          ? { requiredTags: ["reasoning"] as ModelCapabilityId[], difficulty: "high" as const }
          : {}),
        phase: "initial",
        contextHints: {
          ...(promptImages.length > 0 ? { hasImages: true } : {}),
        },
      },
    });
    const t3Target = (() => {
      if (
        (settings.dispatchSchemaVersion === 2 || settings.dispatchSchemaVersion === 3) &&
        explorerTargetDecision.resolved &&
        explorerTargetDecision.selected
      ) {
        return {
          providerId: explorerTargetDecision.selected.providerId,
          modelId: explorerTargetDecision.selected.modelId || null,
          modelEffort: explorerTargetDecision.selected.effort,
          decision: explorerTargetDecision,
        };
      }
      if (settings.dispatchSchemaVersion === 3) {
        throw new Error(`方案探索无法启动：${explorerTargetDecision.reasonSummary}`);
      }
      const requestedModel = settings.tierT3Model.trim();
      if (requestedModel) {
        const matchedProvider = providers.find(
          (p) =>
            p.available &&
            Array.isArray(p.models) &&
            p.models.some((m) => m.id === requestedModel),
        );
        if (matchedProvider) {
          return {
            providerId: matchedProvider.id,
            modelId: requestedModel,
            modelEffort: null as string | null,
            decision: explorerTargetDecision,
          };
        }
        return {
          providerId: settings.taskRouting.design?.providerId || settings.workerAgent,
          modelId: requestedModel,
          modelEffort: settings.taskRouting.design?.effort?.trim() || null,
          decision: explorerTargetDecision,
        };
      }
      if (settings.taskRouting.design?.enabled && settings.taskRouting.design.providerId) {
        const designProvider = settings.taskRouting.design.providerId;
        const designModel = settings.taskRouting.design.modelId.trim();
        return {
          providerId: designProvider,
          modelId:
            designModel ||
            (designProvider === settings.workerAgent
              ? settings.workerModel || null
              : null),
          modelEffort: settings.taskRouting.design.effort?.trim() || null,
          decision: explorerTargetDecision,
        };
      }
      return {
        providerId: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.providerId
          : settings.workerAgent,
        modelId: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.modelId || null
          : settings.workerModel || null,
        modelEffort: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.effort
          : settings.workerEffort || null,
        decision: explorerTargetDecision,
      };
    })();

    const explorerToken = this.mcpGateway.issueToken({
      role: "explorer",
      projectId: payload.projectId,
    });
    const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(explorerToken);
    const constraintsExcerpt = readLedgerExcerptReadOnly(projectRoot, "CONSTRAINTS.md", 2500);
    const stateDigestExcerpt = readLedgerExcerptReadOnly(projectRoot, "STATE_DIGEST.md", 2500);
    const repoMapExcerpt = (() => {
      if (!projectRoot || !fs.existsSync(projectRoot)) return "";
      for (const candidate of resolveLedgerFileCandidates(projectRoot, "REPO_MAP.md")) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          try {
            return fs.readFileSync(candidate, "utf8").slice(0, 2000);
          } catch {
            return "";
          }
        }
      }
      return "";
    })();
    const tasteBlock = this.harness.buildTastePromptBlock(projectRoot);
    const editablePlanId = this.resolveEditableExplorePlanId(
      payload.projectId,
      payload.planId,
    );
    const activePlan = editablePlanId ? this.harness.getPlan(editablePlanId) : null;
    const lane = payload.lane ?? activePlan?.lane ?? "L3_tech_explore";

    const attachedQuotes = this.resolveQuotesFromTrigger(
      "project",
      payload.triggerId,
      payload.quotes,
    );
    const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
      channel: "explorer",
    });
    const explorerInputText =
      payload.text.trim() ||
      (attachedQuotes.length > 0
        ? deriveEffectiveTextWithQuotes("", attachedQuotes)
        : "（请先研读现有工程与创意报告草案并给出方案建议）");

    const initialPrompt = [
      `你正在 GameStudio C2 只读创意探索顾问沙箱（role=explorer）中协助制作人打磨「${project.name}」（引擎：${project.engineType}，轨道：${lane}）的创意报告。`,
      "- **严格只读纪律**：你只能读取工程源码、配置和项目账本以核实事实，**严禁修改任何文件、严禁执行命令或直接派单**。",
      "- **结构化工具（严禁在主总控对话堆叠长回复）**：",
      "  1. 使用 `explorer_update_plan` 创建或原地修订创意报告：将完整创意构想、方案对比与关键权衡以 Markdown 写入 `proposalMd`；将待制作人拍板的关键分歧（最多 3 题，首个选项带推荐默认）写入 `openQuestions`；同时维护文件级 `targetFiles` Task Todo 清单（同文件耦合步骤标注 `executionGranularity='substep'`，独立文件设为 `ticket`）。",
      "  2. 如为批注修订轮次，请在 `changeSummary` 简述本版修改要点，并在 `resolvedAnnotationIds` 回传本轮已吸纳的批注 ID。",
      "  3. `explorer_ask_user` 与 `explorer_reply` 均会被自动收纳进创意报告内部，不会刷屏到主总控对话流。",
      lane === "L3_visual_anchor"
        ? "- **视觉锚点优先（L3_visual_anchor）**：优先确定画风/布局方向与关键约束，给出 `visualAnchorRefs` / `previewHtmlPath` 建议并锁死 Non-Goals 后再允许展开施工工单。"
        : "",
      "",
      buildOutputLanguageDirective(settings.outputLanguage, "worker"),
      ...(constraintsExcerpt ? ["", "## 项目硬约束（CONSTRAINTS.md）", constraintsExcerpt] : []),
      ...(stateDigestExcerpt ? ["", "## 现状摘要（STATE_DIGEST.md）", stateDigestExcerpt] : []),
      ...(repoMapExcerpt ? ["", "## 目录索引（REPO_MAP.md）", repoMapExcerpt] : []),
      ...(tasteBlock ? ["", tasteBlock] : []),
      ...(activePlan
        ? ["", "## 当前创意报告草案", JSON.stringify(activePlan, null, 2)]
        : []),
      ...(promptImages.length > 0
        ? [
            "",
            "## 制作人附带图片参考（只读路径）",
            ...promptImages.map((img) => `- ${img.name}: ${img.absPath}`),
          ]
        : []),
      "",
      "## 本轮制作人输入",
      explorerInputText,
      ...(quotesContextBlock ? ["", quotesContextBlock] : []),
      "",
      buildOutputLanguageReminder(settings.outputLanguage),
    ]
      .filter(Boolean)
      .join("\n");

    let explorerSessionId: string | null = null;
    this.activeExploreTurns.add(payload.projectId);
    this.exploreTurnActedProjects.delete(payload.projectId);
    if (activePlan) {
      this.activeExplorePlanIdsByProject.set(payload.projectId, activePlan.id);
    }
    if (payload.isRevision && activePlan) {
      this.activeExploreRevisionContext.set(payload.projectId, {
        planId: activePlan.id,
        submittedAnnotationIds: payload.submittedAnnotationIds ?? [],
        producerNote: payload.producerNote ?? "",
        touchedPlan: false,
      });
    } else {
      this.activeExploreRevisionContext.delete(payload.projectId);
    }
    this.syncProjectThreadState(payload.projectId);
    this.deps.onBroadcastDispatchUpdated?.(payload.projectId);

    const explorerRecoveryKey = `explorer:${payload.projectId}`;
    const explorerVisitedPools = new Set<string>();
    let expProviderId = t3Target.providerId;
    let expModelId = t3Target.modelId;
    let expEffort: string | null = t3Target.modelEffort ?? null;
    let expDecision: DispatchDecisionRecord | null = t3Target.decision ?? null;

    try {
      const explorerInitialPrompt = appendPluginMcpPromptHints(
        initialPrompt,
        "explorer",
        this.mcpGateway.listAvailablePluginMcpServersForRole("explorer"),
      );
      let handle: { sessionId: string; text: string } | null = null;
      for (let expHop = 0; expHop <= DEFAULT_MAX_HANDOFF_HOPS; expHop++) {
        const effExpModel = await this.resolveEffectiveModelId(expProviderId, expModelId);
        const proactiveExpCooldown = await this.getPoolCooldownForTarget(
          expProviderId,
          effExpModel,
          settings,
        );
        if (proactiveExpCooldown) {
          explorerVisitedPools.add(proactiveExpCooldown.quotaPoolKey);
          const fo = await this.resolveFailoverForTarget({
            currentProviderId: expProviderId,
            currentModelId: effExpModel,
            currentEffort: expEffort,
            activity: "explore_decide",
            difficulty: "high",
            hasImages: promptImages.length > 0,
            taskType: "design",
            ticketModelTier: "t3",
            settings,
            visitedPools: explorerVisitedPools,
            handoffCount: expHop,
          });
          if (!fo.switched) {
            throw new Error(fo.userMessage);
          }
          expProviderId = fo.providerId;
          expModelId = fo.modelId;
          expEffort = fo.modelEffort ?? null;
          expDecision = fo.dispatchDecision ?? null;
        }

        try {
          recordExecutionEvent(this.deps.db, {
            projectId: payload.projectId,
            kind: "coordinator_plan_start",
            fromNodeId: "user",
            toNodeId: "explorer",
            actorRole: "方案探索",
            agentId: expProviderId,
            modelId: expModelId,
            effectiveModelLabel: expModelId || "默认模型",
            title: "方案探索会话启动",
            detailMd: payload.text.slice(0, 200),
            status: "running",
            ...(expDecision ? { payload: { dispatchDecision: expDecision } } : {}),
          });
          handle = await this.driver.startSession({
            projectId: payload.projectId,
            role: "explorer",
            providerId: expProviderId,
            modelId: expModelId,
            ...(expEffort ? { modelEffort: expEffort } : {}),
            cwd,
            initialPrompt: explorerInitialPrompt,
            ...(promptImages.length > 0 ? { images: promptImages } : {}),
            mcpToken: explorerToken,
            mcpHttpUrl,
            sandboxPolicy: {
              ...EXPLORER_SANDBOX_POLICY,
              allowedWorkspaceRoot: cwd,
              ...(promptImages.length > 0
                ? { allowedReadOnlyPaths: promptImages.map((img) => img.absPath) }
                : {}),
            },
            onSessionCreated: (sid) => {
              explorerSessionId = sid;
            },
          });
          this.recoveryTracker.clear(explorerRecoveryKey);
          break;
        } catch (expErr) {
          if (expErr instanceof EffectShutdownAbortError || this.closed) {
            throw expErr;
          }
          const msg = expErr instanceof Error ? expErr.message : String(expErr);
          const poolId = this.extractPoolIdForTarget(expProviderId, effExpModel, msg);
          const dec = await evaluateRecoveryDecision({
            key: explorerRecoveryKey,
            rateLimitKey: this.quotaCooldowns.buildPoolKey(expProviderId, poolId),
            errorMessage: msg,
            tracker: this.recoveryTracker,
            connectivityProbe: this.connectivityProbe,
            maxAutoHealRounds: 0,
            treatRepeatedRateLimitAsCooldown:
              settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
            networkBackoffBaseMs: this.deps.networkBackoffBaseMs,
            networkBackoffMaxMs: this.deps.networkBackoffMaxMs,
            maxNetworkWaitMs: this.deps.maxNetworkWaitMs,
            authReprobeDelaysMs: this.deps.authReprobeDelaysMs,
          });
          if (dec.action === "wait_network") {
            throw new EffectLaterError(dec.delayMs, dec.reason);
          }
          if (dec.action === "failover_quota") {
            this.quotaCooldowns.markPoolExhausted({
              providerId: expProviderId,
              poolId,
              lastError: msg,
              resetHint: dec.resetHint,
              cooldownMs: dec.suggestedCooldownMs,
              source: "runtime_error",
            });
            explorerVisitedPools.add(this.quotaCooldowns.buildPoolKey(expProviderId, poolId));
            const fo = await this.resolveFailoverForTarget({
              currentProviderId: expProviderId,
              currentModelId: effExpModel,
              currentEffort: expEffort,
              activity: "explore_decide",
              difficulty: "high",
              hasImages: promptImages.length > 0,
              taskType: "design",
              ticketModelTier: "t3",
              settings,
              visitedPools: explorerVisitedPools,
              handoffCount: expHop,
            });
            if (fo.switched) {
              if (explorerSessionId) {
                await this.driver.stopSession(explorerSessionId).catch(() => undefined);
                explorerSessionId = null;
              }
              expProviderId = fo.providerId;
              expModelId = fo.modelId;
              expEffort = fo.modelEffort ?? null;
              expDecision = fo.dispatchDecision ?? null;
              continue;
            }
          }
          throw expErr;
        }
      }
      if (!handle) {
        throw new Error("方案探索未找到可用健康模型，已停止。");
      }
      explorerSessionId = explorerSessionId ?? handle.sessionId;
      const revCtx = this.activeExploreRevisionContext.get(payload.projectId);
      const fallbackText = handle.text.trim();
      if (!this.exploreTurnActedProjects.has(payload.projectId) && fallbackText) {
        const targetId = this.resolveEditableExplorePlanId(
          payload.projectId,
          revCtx?.planId ?? activePlan?.id,
        );
        const existingTarget = targetId ? this.harness.getPlan(targetId) : null;
        const nextPlan = existingTarget
          ? this.harness.createOrUpdatePlan({
              id: existingTarget.id,
              projectId: payload.projectId,
              title: existingTarget.title,
              proposalMd: existingTarget.proposalMd.trim()
                ? existingTarget.proposalMd
                : fallbackText,
              latestExplorerNote: fallbackText.slice(0, 2000),
              ...(revCtx
                ? {
                    bumpRevision: true,
                    changeSummary: `结合 ${revCtx.submittedAnnotationIds.length} 条批注修订创意报告`,
                    producerNote: revCtx.producerNote || undefined,
                  }
                : {}),
              status: existingTarget.status === "exploring" ? "ready" : existingTarget.status,
              revising: false,
            })
          : this.harness.createOrUpdatePlan({
              projectId: payload.projectId,
              lane,
              status: "ready",
              title: payload.text.trim().slice(0, 60) || "创意方案报告",
              summary: fallbackText.slice(0, 220),
              proposalMd: fallbackText,
              latestExplorerNote: fallbackText.slice(0, 2000),
              revising: false,
            });
        this.activeExplorePlanIdsByProject.set(payload.projectId, nextPlan.id);
        if (revCtx) {
          revCtx.touchedPlan = true;
          revCtx.updatedPlanId = nextPlan.id;
        }
      }

      if (
        revCtx &&
        revCtx.touchedPlan &&
        revCtx.submittedAnnotationIds.length > 0
      ) {
        const resolvedPlanId = revCtx.updatedPlanId ?? revCtx.planId;
        this.reportAnnotations.markAnnotationsResolvedByIds(
          payload.projectId,
          "explore_plan",
          resolvedPlanId,
          revCtx.submittedAnnotationIds,
        );
        this.harness.appendAddressedAnnotationsToLatestRevision(
          resolvedPlanId,
          revCtx.submittedAnnotationIds,
        );
      }
    } catch (err) {
      if (err instanceof EffectShutdownAbortError || this.closed) {
        throw err instanceof EffectShutdownAbortError
          ? err
          : new EffectShutdownAbortError("Server shutting down");
      }
      throw err;
    } finally {
      const trackedPlanId =
        this.activeExploreRevisionContext.get(payload.projectId)?.updatedPlanId ??
        this.activeExploreRevisionContext.get(payload.projectId)?.planId ??
        this.activeExplorePlanIdsByProject.get(payload.projectId) ??
        activePlan?.id;
      this.activeExploreTurns.delete(payload.projectId);
      this.exploreTurnActedProjects.delete(payload.projectId);
      this.activeExplorePlanIdsByProject.delete(payload.projectId);
      this.activeExploreRevisionContext.delete(payload.projectId);
      if (trackedPlanId) {
        const latestPlan = this.harness.getPlan(trackedPlanId);
        if (latestPlan && !isExplorePlanConverted(latestPlan)) {
          const settled = this.harness.createOrUpdatePlan({
            id: latestPlan.id,
            projectId: payload.projectId,
            title: latestPlan.title,
            status:
              latestPlan.status === "exploring" &&
              (latestPlan.proposalMd.trim().length > 0 ||
                latestPlan.tasks.length > 0 ||
                latestPlan.openQuestions.length > 0)
                ? "ready"
                : latestPlan.status,
            revising: false,
          });
          this.upsertCreativeReportAnchorMessage(payload.projectId, settled, {
            revising: false,
          });
        } else if (latestPlan) {
          this.upsertCreativeReportAnchorMessage(payload.projectId, latestPlan, {
            revising: false,
          });
        }
      }
      if (explorerSessionId) {
        await this.driver.stopSession(explorerSessionId).catch(() => undefined);
      }
      this.mcpGateway.revokeToken(explorerToken);
      if (!this.closed) {
        this.syncProjectThreadState(payload.projectId);
        this.deps.onBroadcastDispatchUpdated?.(payload.projectId);
      }
    }
  }

  private async handleLaunchAssignmentEffect(payload: {
    projectId: string;
    ticketId: string;
    assignmentId: string;
    priorityHuman?: boolean;
    isCrossCliHandoff?: boolean;
    handoffInteractionId?: string | null;
    recovery?: boolean;
  }): Promise<void> {
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (this.drainingForRestart) {
      throw new EffectLaterError(
        1_000,
        "Server is draining for graceful restart; deferring new assignment launch",
      );
    }
    if (!this.started) {
      await this.mcpGateway.start();
    }
    const ticket = this.engine.getTicket(payload.ticketId);
    const assignment = this.engine.getAssignment(payload.assignmentId);
    if (
      !ticket ||
      !assignment ||
      ticket.archivedAt !== null ||
      ticket.status !== "queued" ||
      ticket.endedAt != null ||
      ticket.activeAssignmentId !== assignment.id
    ) {
      return;
    }

    // 发射前纯事件驱动依赖守卫：绝不再用 3s/30s EffectLaterError 伪轮询空转
    const depCheck = this.engine.recheckDependenciesBeforeLaunch(ticket.id);
    if (depCheck.blocked) {
      return;
    }

    // Proactive quota & capability avoidance: skip cooled/below-buffer/incapable pools before spawning a doomed CLI process
    const preLaunchSettings = this.readSettingsSnapshot();
    const prePendingInputs = this.engine.listPendingInputs(ticket.id);
    const preLaunchTriggerIds = this.collectTicketTriggerIds(
      ticket,
      prePendingInputs.map((inp) => inp.triggerId),
    );
    const preLaunchImages = this.attachments.listPromptImagesForTriggers(
      ticket.projectId,
      preLaunchTriggerIds,
    );
    const hasPreLaunchImages = preLaunchImages.length > 0;
    const effectiveTicketModel = await this.resolveEffectiveModelId(
      ticket.providerId,
      ticket.modelId,
    );
    const proactiveCooldown = await this.getPoolCooldownForTarget(
      ticket.providerId,
      effectiveTicketModel,
      preLaunchSettings,
    );
    const rawPreLaunchProviders =
      this.driver.getCachedProviders?.() ??
      this.lastKnownProviders ??
      (await this.driver.listProviders(false).catch(() => []));
    if (rawPreLaunchProviders.length > 0) {
      this.lastKnownProviders = rawPreLaunchProviders;
    }
    const hasProbedModels = rawPreLaunchProviders.some(
      (p) => Array.isArray(p.models) && p.models.length > 0,
    );
    const needsPreLaunchCapCheck =
      hasProbedModels &&
      (hasPreLaunchImages ||
        Boolean(ticket.requiredCapabilities?.includes("vision")) ||
        Boolean(ticket.requiredCapabilities?.includes("image_generation")) ||
        Boolean(ticket.requiredCapabilities?.includes("video_generation"))) ||
      (rawPreLaunchProviders.length > 0 && ticket.activityId === "image_create");
    const preLaunchCapCheck = needsPreLaunchCapCheck
      ? await this.resolveCapabilityDispatch({
          settings: preLaunchSettings,
          request: {
            activity: ticket.activityId ?? "code_build",
            difficulty: ticket.taskDifficulty ?? "medium",
            requiredCapabilities: ticket.requiredCapabilities ?? [],
            phase: "initial",
            contextHints: {
              ...(hasPreLaunchImages ? { hasImages: true } : {}),
              explicitOverride: {
                providerId: ticket.providerId,
                modelId: effectiveTicketModel ?? "",
              },
            },
            strictExplicitOverride: true,
          },
        })
      : null;
    if (preLaunchCapCheck?.resolved && !ticket.dispatchDecision) {
      this.engine.updateTicketDispatchDecision(ticket.id, preLaunchCapCheck);
    }
    if (proactiveCooldown || (preLaunchCapCheck && !preLaunchCapCheck.resolved)) {
      const { visitedPools, handoffCount } = this.collectTicketVisitedPools(ticket.id);
      if (proactiveCooldown) {
        visitedPools.add(proactiveCooldown.quotaPoolKey);
      }
      const fo = await this.resolveFailoverForTarget({
        currentProviderId: ticket.providerId,
        currentModelId: effectiveTicketModel,
        currentEffort: ticket.modelEffort ?? null,
        activity: ticket.activityId,
        difficulty: ticket.taskDifficulty,
        requiredCapabilities: ticket.requiredCapabilities,
        hasImages: hasPreLaunchImages,
        taskType: ticket.taskType ?? "coding",
        ticketModelTier: ticket.modelTier,
        settings: preLaunchSettings,
        visitedPools,
        handoffCount,
      });
      if (fo.switched) {
        const reasonTag = proactiveCooldown
          ? `proactive_cooldown:${proactiveCooldown.quotaPoolKey}`
          : "capability_reroute";
        const inter = this.recordAndAnnounceWorkerHandoff({
          ticket,
          fromAssignmentId: assignment.id,
          fromProviderId: ticket.providerId,
          fromModelId: effectiveTicketModel,
          toProviderId: fo.providerId,
          toModelId: fo.modelId,
          toTier: fo.modelTier,
          reason: reasonTag,
          detailText: proactiveCooldown
            ? `订阅池 ${proactiveCooldown.quotaPoolKey} 处于冷却/余量预警，启动前自动交接：${ticket.providerId}${effectiveTicketModel ? ` / ${effectiveTicketModel}` : ""} → ${fo.providerId} / ${fo.modelId}`
            : `启动前能力校验自动路由：${ticket.providerId}${effectiveTicketModel ? ` / ${effectiveTicketModel}` : ""} → ${fo.providerId} / ${fo.modelId}`,
          dispatchDecision: fo.dispatchDecision ?? null,
        });
        this.engine.failoverTicket(ticket.id, {
          providerId: fo.providerId,
          modelId: fo.modelId,
          modelEffort: fo.modelEffort ?? null,
          modelTier: fo.modelTier,
          dispatchDecision: fo.dispatchDecision ?? null,
          reason: proactiveCooldown
            ? proactiveCooldown.lastError || proactiveCooldown.quotaPoolKey
            : fo.dispatchDecision?.reasonSummary || "capability_reroute",
          isCrossCliHandoff: fo.providerId !== ticket.providerId,
          handoffInteractionId: inter.id,
        });
        this.effects.kick();
        this.projectTicketState(ticket.id);
        return;
      }

      if (fo.dispatchDecision) {
        this.engine.updateTicketDispatchDecision(ticket.id, fo.dispatchDecision);
      }
      const terminalTicket = this.engine.workerReport(ticket.id, {
        state: "failed",
        summary: fo.userMessage,
      });
      this.recordTerminalFailureArtifacts(
        ticket.projectId,
        ticket.id,
        terminalTicket,
        "failed",
        fo.userMessage,
        proactiveCooldown ? "quota_exhausted" : "terminal_failure",
      );
      this.projectTicketState(ticket.id);
      return;
    }

    const project = this.deps.projectService.requireProjectById(ticket.projectId);
    const projectRoot = this.resolveProjectRoot(ticket.projectId);
    const unityExclusiveSerial =
      project.engineType === "unity" && requiresUnityEditorExclusiveSerial(ticket);
    const explicitSerial = ticket.workspaceMode === "serial_shared" || unityExclusiveSerial;
    const unitySafeParallel =
      project.engineType === "unity" ? isUnitySafeParallelTicket(ticket) : true;
    const allowConcurrentReadOnly =
      !explicitSerial && isParallelResearchTicket(ticket);
    let acquiredSerialLease = false;
    let enteredConcurrentReadOnly = false;
    if (explicitSerial) {
      const leaseHolder = this.serialSharedLeases.get(ticket.projectId);
      if (leaseHolder && leaseHolder !== ticket.id) {
        throw new EffectLaterError(300, `serial_shared lease held by ${leaseHolder}`);
      }
      this.serialSharedLeases.set(ticket.projectId, ticket.id);
      acquiredSerialLease = true;
    }

    try {
      const plan = await this.worktrees.planWorkspaceMode(projectRoot, {
        engineType: project.engineType,
        forceSerial: explicitSerial,
        hasExclusiveLock: unityExclusiveSerial && !unitySafeParallel,
        allowDirtySnapshot: !explicitSerial,
      });

      const effectiveMode: WorkspaceMode =
        plan.mode === "serial_shared" ? "serial_shared" : ticket.workspaceMode;
      const runAsConcurrentReadOnly =
        effectiveMode === "serial_shared" && allowConcurrentReadOnly;

      if (effectiveMode === "serial_shared" && !runAsConcurrentReadOnly) {
        const leaseHolder = this.serialSharedLeases.get(ticket.projectId);
        if (leaseHolder && leaseHolder !== ticket.id) {
          throw new EffectLaterError(
            300,
            `serial_shared lease held by ${leaseHolder}`,
          );
        }
        const otherRunning = this.engine
          .listTickets(ticket.projectId)
          .find(
            (other) =>
              other.id !== ticket.id &&
              other.workspaceMode === "serial_shared" &&
              other.status === "running" &&
              !this.concurrentReadOnlyTickets.has(other.id),
          );
        if (otherRunning) {
          throw new EffectLaterError(
            300,
            `serial_shared busy (${otherRunning.id})`,
          );
        }
        this.serialSharedLeases.set(ticket.projectId, ticket.id);
        acquiredSerialLease = true;
      } else if (acquiredSerialLease) {
        this.releaseSerialSharedLease(ticket.projectId, ticket.id);
        acquiredSerialLease = false;
      }

      if (
        !this.slots.tryAcquire(ticket.id, {
          priorityHuman: payload.priorityHuman === true,
        })
      ) {
        throw new EffectLaterError(400, "WorkerSlots capacity reached");
      }

      if (runAsConcurrentReadOnly) {
        this.concurrentReadOnlyTickets.add(ticket.id);
        enteredConcurrentReadOnly = true;
      }

      let workerCwd =
        projectRoot ??
        resolveUnboundProjectScratchDir(this.deps.config.dataDir, ticket.projectId);
      let workerToken = "";
      let sessionId: string | null = null;
      let staleLaunchAborted = false;

      try {
        if (effectiveMode === "isolated_worktree" && projectRoot) {
          if (ticket.worktreePath && fs.existsSync(ticket.worktreePath)) {
            workerCwd = ticket.worktreePath;
          } else {
            const wt = await this.worktrees.createWorktree({
              projectRoot,
              ticketId: ticket.id,
              slug: ticket.title,
              targetBranch: plan.targetBranch,
              baseCommitSha: plan.baseCommitSha,
              snapshotUsed: plan.snapshotUsed,
            });
            workerCwd = wt.worktreePath;
            this.engine.assignWorkspace(ticket.id, {
              workspaceMode: "isolated_worktree",
              worktreePath: wt.worktreePath,
              branchName: wt.branchName,
              baseGitRef: wt.baseCommitSha,
              targetBranch: wt.targetBranch,
            });
          }
        } else {
          this.engine.assignWorkspace(ticket.id, {
            workspaceMode: "serial_shared",
            worktreePath: null,
            branchName: null,
            baseGitRef: plan.baseCommitSha,
            targetBranch: plan.targetBranch,
          });
        }

        const pendingInputs = this.engine.listPendingInputs(ticket.id);
        const pendingIds = pendingInputs.map((i) => i.id);
        const constraintsExcerpt = readConstraintsReadOnly(workerCwd);
        const refreshedTicket = this.engine.getTicket(ticket.id)!;
        const workerTriggerIds = this.collectTicketTriggerIds(
          refreshedTicket,
          pendingInputs.map((inp) => inp.triggerId),
        );
        const workerImages = this.attachments.listPromptImagesForTriggers(
          refreshedTicket.projectId,
          workerTriggerIds,
        );
        const workerAttachmentLines =
          workerImages.length > 0
            ? [
                "",
                "## 附带图片（只读路径，可直接查看或结合上下文处理）",
                ...workerImages.map(
                  (img) =>
                    `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
                ),
              ]
            : [];
        const rawWorkerProvList =
          this.driver.getCachedProviders?.() ?? this.lastKnownProviders ?? [];
        const workerProvInfo = this.augmentProvidersWithCapabilities(rawWorkerProvList).find(
          (p) => p.id === refreshedTicket.providerId,
        );
        const activeImageGenSources =
          refreshedTicket.activityId === "image_create" ||
          refreshedTicket.requiredCapabilities?.includes("image_generation")
            ? this.imageGenRegistry.listActiveSourcesForProvider(
                refreshedTicket.providerId,
                workerProvInfo,
              )
            : [];
        const imageGenHints =
          activeImageGenSources.length > 0
            ? this.imageGenRegistry.getExecutionHintsForProvider(
                refreshedTicket.providerId,
                effectiveTicketModel ?? refreshedTicket.modelId,
                workerProvInfo,
              )
            : [];
        const imageGenContractSection = buildImageGenExecutionContractPrompt({
          activityId: refreshedTicket.activityId,
          requiredCapabilities: refreshedTicket.requiredCapabilities,
          providerId: refreshedTicket.providerId,
          providerDisplayName: workerProvInfo?.displayName,
          modelId: effectiveTicketModel ?? refreshedTicket.modelId,
          decision: preLaunchCapCheck?.resolved
            ? preLaunchCapCheck
            : refreshedTicket.dispatchDecision ?? null,
          activeSources: activeImageGenSources,
          executionHints: imageGenHints,
        });
        const videoGenContractSection = buildVideoGenExecutionContractPrompt({
          requiredCapabilities: refreshedTicket.requiredCapabilities,
          providerId: refreshedTicket.providerId,
          providerDisplayName: workerProvInfo?.displayName,
          modelId: effectiveTicketModel ?? refreshedTicket.modelId,
          decision: preLaunchCapCheck?.resolved
            ? preLaunchCapCheck
            : refreshedTicket.dispatchDecision ?? null,
        });

        let progressiveSkillsSection = "";
        if (this.deps.skillService) {
          try {
            const availableSkills = this.deps.skillService.listSkillsForProject(
              refreshedTicket.projectId,
            );
            const skillPick = selectSkillsForWorker({
              skills: availableSkills,
              engineType: project.engineType,
              taskType: refreshedTicket.taskType ?? null,
              roleLabel: refreshedTicket.roleLabel,
              taskTitle: refreshedTicket.title,
              query: refreshedTicket.mandate,
              limit: 4,
            });
            if (skillPick.selected.length > 0) {
              progressiveSkillsSection = materializeAndCompileProgressiveSkills(
                skillPick.selected,
                workerCwd,
              );
            }
          } catch {
            progressiveSkillsSection = "";
          }
        }

        const priorAssignments = this.engine.listAssignments(refreshedTicket.id);
        const previousAttempt = priorAssignments.find(
          (a) => a.id !== assignment.id && a.attemptNo < assignment.attemptNo,
        );
        const effectiveCrossCliHandoff = Boolean(
          payload.isCrossCliHandoff ||
            (previousAttempt && previousAttempt.providerId !== refreshedTicket.providerId),
        );
        const priorSessionId = effectiveCrossCliHandoff
          ? null
          : assignment.attemptNo > 1 ||
              refreshedTicket.retainedReason?.startsWith("waiting_network:")
            ? this.engine.getLastDriverSessionId(
                refreshedTicket.id,
                refreshedTicket.providerId,
              )
            : null;

        const settings = this.readSettingsSnapshot();
        const sprintContractSection = refreshedTicket.sprintContract
          ? formatSprintContractPromptSection(refreshedTicket.sprintContract)
          : "";
        const tastePromptBlock = this.harness.buildTastePromptBlock(projectRoot);
        const mergeResumeSection =
          refreshedTicket.retainedReason === "merge_conflict_user_resume"
            ? (() => {
                const mq = this.mergeQueue.getItem(refreshedTicket.id);
                const prevFiles = mq?.conflictingFiles ?? [];
                const lastAudit = mq?.resolutionAudit?.slice(-2) ?? [];
                const lines = [
                  "",
                  "## 合并冲突续解上下文（来自制作人实时指令）",
                  `- 目标主干分支：${refreshedTicket.targetBranch || "main"}`,
                  ...(prevFiles.length > 0
                    ? [`- 此前冲突文件：${prevFiles.join("、")}`]
                    : []),
                  ...(mq?.escalationReason
                    ? [`- 上次阻断原因：${mq.escalationReason}`]
                    : []),
                  ...(lastAudit.length > 0
                    ? [
                        "- 最近自动整合记录：",
                        ...lastAudit.map(
                          (rec) =>
                            `  - [${rec.stage}${rec.escalated ? "·升档" : ""}] ${rec.outcome}: ${rec.summary}`,
                        ),
                      ]
                    : []),
                  "- 执行要求：请先检查当前分支与工作区状态，拉入/合并最新目标主干，严格按下方制作人最新消息解决冲突（非功能冲突保留双方功能）、清理全部冲突标记、跑通测试与 `git commit`，然后重新调用 `worker_request_merge` 提交合入！",
                ];
                return lines.join("\n");
              })()
            : "";
        let handoffSection = "";
        if (payload.handoffInteractionId || assignment.attemptNo > 1) {
          const handoffCtx = buildHighFidelityHandoffContext({
            db: this.deps.db,
            streamStore: this.workerStreams,
            ticket: {
              id: refreshedTicket.id,
              projectId: refreshedTicket.projectId,
              title: refreshedTicket.title,
              mandate: refreshedTicket.mandate,
              roleLabel: refreshedTicket.roleLabel,
              baseGitRef: refreshedTicket.baseGitRef,
              worktreePath: refreshedTicket.worktreePath,
              branchName: refreshedTicket.branchName,
            },
            pendingInputs,
            fromProviderId: previousAttempt?.providerId ?? refreshedTicket.providerId,
            fromModelId: previousAttempt?.modelId ?? refreshedTicket.modelId,
            toProviderId: refreshedTicket.providerId,
            toModelId: refreshedTicket.modelId,
            reason:
              refreshedTicket.retainedReason === "quota_failover"
                ? "前任模型达到订阅上限，由同款/达标备选模型无损接力"
                : refreshedTicket.retainedReason === "stage_delegate"
                  ? "前一阶段专家完成并主动交棒给当前执行器"
                  : refreshedTicket.retainedReason === "manual_handoff"
                    ? "制作人手动指定当前执行器接棒"
                    : "工单重排恢复执行",
            worktreeCwd: workerCwd,
            outputLanguage: settings.outputLanguage,
          });
          let interPrefix = "";
          if (payload.handoffInteractionId) {
            const interRow = listTicketInteractions(this.deps.db, refreshedTicket.id).find(
              (x) => x.id === payload.handoffInteractionId,
            );
            if (interRow) {
              try {
                const parsedSummary = JSON.parse(interRow.summaryJson || "{}") as Record<string, unknown>;
                const extraLines: string[] = [];
                if (typeof parsedSummary.handoffSummary === "string" && parsedSummary.handoffSummary.trim()) {
                  extraLines.push(`### 上一阶段自述交接清单\n${parsedSummary.handoffSummary.trim()}`);
                }
                if (typeof parsedSummary.nextStageMandate === "string" && parsedSummary.nextStageMandate.trim()) {
                  extraLines.push(`### 本阶段专属接棒要求（请务必落实后提交合入）\n${parsedSummary.nextStageMandate.trim()}`);
                }
                if (typeof parsedSummary.note === "string" && parsedSummary.note.trim()) {
                  extraLines.push(`### 制作人人工交接补充说明\n${parsedSummary.note.trim()}`);
                }
                if (extraLines.length > 0) {
                  interPrefix = `\n\n${extraLines.join("\n\n")}`;
                }
              } catch {}
            }
            attachTargetAssignmentToInteraction(
              this.deps.db,
              payload.handoffInteractionId,
              {
                toAssignmentId: assignment.id,
                toSeq: handoffCtx.toSeq,
                gitSha: handoffCtx.gitSha,
              },
            );
          }
          handoffSection = `${interPrefix}\n\n${handoffCtx.markdown}`;
        }

        const workerPrompt = [
          `你正在执行 GameStudio 工单 [${refreshedTicket.id}]：${refreshedTicket.title}`,
          `- 任务活动 / 聚焦方向：${refreshedTicket.roleLabel}`,
          `- 工作目录：${workerCwd}`,
          refreshedTicket.branchName
            ? `- 隔离分支：${refreshedTicket.branchName}（请完成改动与自测并 git commit 在当前分支，**禁止**直接修改主干分支）`
            : runAsConcurrentReadOnly
              ? `- 工作模式：并行只读调研工作区（仅读取仓库与输出调研结论/新建独立调研文档，严禁修改任何业务代码或已有文件）`
              : `- 工作模式：串行共享工作区`,
          ...(assignment.attemptNo > 1
            ? [
                `- 重试续做提示：当前为第 ${assignment.attemptNo} 次尝试，请先检查当前工作区已有文件与进度并在此基础上继续完成，避免重复重写。`,
              ]
            : []),
          "",
          "## 授权范围（Mandate）",
          refreshedTicket.mandate,
          ...(sprintContractSection ? ["", sprintContractSection] : []),
          ...(imageGenContractSection ? ["", imageGenContractSection] : []),
          ...(videoGenContractSection ? ["", videoGenContractSection] : []),
          ...(tastePromptBlock ? ["", tastePromptBlock] : []),
          ...(mergeResumeSection ? [mergeResumeSection] : []),
          "",
          buildOutputLanguageDirective(settings.outputLanguage, "worker"),
          ...(constraintsExcerpt ? ["", "## 硬约束（不可违背）", constraintsExcerpt] : []),
          ...(progressiveSkillsSection
            ? ["", "## 推荐能力包（按引擎与任务类型精准匹配）", progressiveSkillsSection]
            : []),
          "",
          "## 待处理输入",
          ...pendingInputs.map((inp) =>
            inp.kind === "origin" &&
            inp.text.trim() === refreshedTicket.mandate.trim()
              ? `- [triggerId=${inp.triggerId}] (origin) 见上方「授权范围（Mandate）」中的制作人原话与总控调度理解`
              : `- [triggerId=${inp.triggerId}] (${inp.kind}) ${inp.text}`,
          ),
          ...workerAttachmentLines,
          "",
          buildWorkerTaskReportPromptSection({
            taskType: refreshedTicket.taskType,
            roleLabel: refreshedTicket.roleLabel,
            title: refreshedTicket.title,
            mandate: refreshedTicket.mandate,
          }),
          "",
          "## 必须使用的协作 MCP 工具",
          "- 进度汇报 / 阻塞提问：`worker_report(state, summary, humanAction?, taskReport?)`",
          "- 阶段性检查新追加指令：`worker_check_inputs()`（提交结单时系统也会自动校验未读追单）",
          "- 按需分页/搜索回看历史会话：`worker_read_session(afterSeq?, limit?, scope?)` / `worker_search_session(query, scope?)`",
          "- 按需跨 CLI 协同（仅遇到瓶颈或需多阶段接力时使用）：`worker_consult_peer(question, ...)`（只读专家会诊）、`worker_request_review(focusAreas?, ...)`（异构模型盲审）、`worker_delegate_stage(handoffSummary, nextStageMandate, ...)`（阶段提交后安全交棒下一专业 CLI）",
          "- 若后续追加消息超出本工单授权范围：调用 `worker_handback(triggerId, reason)` 原样退回总控",
          refreshedTicket.branchName
            ? "- 在当前隔离分支 commit 且通过验证后：调用 `worker_request_merge(summary, verificationEvidence, taskReport?)` 提交本地合入队列"
            : "- 完成后调用 `worker_report(state='ready', summary=..., taskReport?)`",
          ...(handoffSection ? [handoffSection] : []),
          "",
          buildOutputLanguageReminder(settings.outputLanguage),
        ].join("\n");

      workerToken = this.mcpGateway.issueToken({
        role: "worker",
        projectId: refreshedTicket.projectId,
        ticketId: refreshedTicket.id,
        assignmentId: assignment.id,
        allowedWorkspaceRoot: workerCwd,
      });
      const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(workerToken);

      // Fast pre-launch connectivity gate when waking from waiting_network
      if (refreshedTicket.retainedReason?.startsWith("waiting_network:")) {
        const probeRes = await this.connectivityProbe.check();
        if (!probeRes.reachable) {
          await this.handleWorkerFailure(
            refreshedTicket.id,
            null,
            workerToken,
            new Error(`network error: ${probeRes.detail ?? "no such host"}`),
            settings,
            assignment.id,
          );
          workerToken = "";
          return;
        }
      }

      const preStart = this.engine.getTicket(ticket.id);
      if (
        !preStart ||
        preStart.archivedAt !== null ||
        preStart.endedAt != null ||
        preStart.status !== "queued" ||
        preStart.activeAssignmentId !== assignment.id
      ) {
        this.slots.release(ticket.id);
        this.mcpGateway.revokeToken(workerToken);
        workerToken = "";
        return;
      }

      const isNetworkResume = Boolean(
        refreshedTicket.retainedReason?.startsWith("waiting_network:"),
      );
      const isHostRestartResume = Boolean(payload.recovery && !isNetworkResume);
      const resumeLines = [
        isNetworkResume
          ? "此前运行因网络或进程中断暂停，现已恢复。请接着之前的进度继续完成本工单，完成后请调用收尾 MCP 工具汇报。"
          : isHostRestartResume
            ? `服务因升级或重启短暂中断，现已恢复执行（工单 [${refreshedTicket.id}]「${refreshedTicket.title}」第 ${assignment.attemptNo} 次尝试）。请先核对当前工作区已有进度，接着中断前的工作继续完成本工单，切勿重头重做；全部完成后请调用收尾 MCP 工具汇报。`
            : `工单 [${refreshedTicket.id}]（「${refreshedTicket.title}」）已恢复执行（第 ${assignment.attemptNo} 次尝试）。请先检查当前工作区已有变更，结合以下最新输入继续完成本工单。`,
      ];
      if (mergeResumeSection) {
        resumeLines.push(mergeResumeSection);
      }
      if (imageGenContractSection) {
        resumeLines.push("", imageGenContractSection);
      }
      if (videoGenContractSection) {
        resumeLines.push("", videoGenContractSection);
      }
      if (pendingInputs.length > 0) {
        resumeLines.push(
          "",
          "## 待处理输入",
          ...pendingInputs.map(
            (inp) => `- [triggerId=${inp.triggerId}] (${inp.kind}) ${inp.text}`,
          ),
        );
      }
      if (workerAttachmentLines.length > 0) {
        resumeLines.push(...workerAttachmentLines);
      }
      resumeLines.push("", buildOutputLanguageReminder(settings.outputLanguage));
      const resumePrompt = resumeLines.join("\n");

      this.ensureInputsRecordedInStream(
        refreshedTicket.projectId,
        refreshedTicket.id,
        assignment.id,
        pendingInputs,
      );
      this.workerStreams.beginTurn(ticket.id);

      let lastLiveBroadcastAt = 0;
      const notifyLiveLogUpdate = () => {
        const now = Date.now();
        if (now - lastLiveBroadcastAt >= 400) {
          lastLiveBroadcastAt = now;
          this.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
        }
      };

      const workerPluginServers =
        this.mcpGateway.listAvailablePluginMcpServersForRole("worker");
      const finalWorkerPrompt = appendPluginMcpPromptHints(
        workerPrompt,
        "worker",
        workerPluginServers,
      );
      const finalResumePrompt = appendPluginMcpPromptHints(
        resumePrompt,
        "worker",
        workerPluginServers,
      );
      const handle = await this.driver.startSession({
        projectId: refreshedTicket.projectId,
        role: "worker",
        providerId: refreshedTicket.providerId,
        modelId: refreshedTicket.modelId,
        modelEffort: refreshedTicket.modelEffort ?? null,
        cwd: workerCwd,
        ticketId: refreshedTicket.id,
        assignmentId: assignment.id,
        initialPrompt: finalWorkerPrompt,
        ...(workerImages.length > 0 ? { images: workerImages } : {}),
        resumeSessionId: priorSessionId,
        resumePrompt: finalResumePrompt,
        mcpToken: workerToken,
        mcpHttpUrl,
        sandboxPolicy: {
          ...WORKER_SANDBOX_POLICY,
          allowedWorkspaceRoot: workerCwd,
          ...(workerImages.length > 0
            ? { allowedReadOnlyPaths: workerImages.map((img) => img.absPath) }
            : {}),
        },
        onModelResolved: (resolvedModel) => {
          if (!refreshedTicket.modelId && resolvedModel) {
            this.engine.updateAssignmentModel(
              ticket.id,
              assignment.id,
              resolvedModel,
              refreshedTicket.modelTier,
            );
          }
        },
        onSessionCreated: (sid, meta) => {
          const marked = this.engine.markAssignmentRunning(ticket.id, assignment.id, sid);
          if (!marked) {
            staleLaunchAborted = true;
            this.slots.release(ticket.id);
            if (workerToken) {
              this.mcpGateway.revokeToken(workerToken);
              workerToken = "";
            }
            void this.driver.stopSession(sid).catch(() => undefined);
            return;
          }
          sessionId = sid;
          this.activeSessionTokens.set(sid, workerToken);
          this.activityTracker.start(ticket.id);
          this.engine.markInputsDelivered(ticket.id, pendingIds);
          this.workerStreams.updateDeliveryStatusByTriggers(
            refreshedTicket.projectId,
            ticket.id,
            pendingInputs.map((i) => i.triggerId),
            "delivered",
          );
          this.workerStreams.recordSystemEvent({
            projectId: refreshedTicket.projectId,
            ticketId: ticket.id,
            assignmentId: assignment.id,
            subject: "session_started",
            body: `Worker #${assignment.attemptNo} (${refreshedTicket.providerId}${refreshedTicket.modelId ? ` · ${refreshedTicket.modelId}` : ""}) ${meta?.resumed ? "已热恢复原会话" : "已启动会话"}`,
          });
          recordExecutionEvent(this.deps.db, {
            projectId: refreshedTicket.projectId,
            capsuleMessageId: this.getTicketCapsuleId(ticket.id),
            jobId: ticket.id,
            kind: "worker_started",
            fromNodeId: "coordinator",
            toNodeId: `worker:${ticket.id}`,
            actorRole: refreshedTicket.roleLabel,
            agentId: refreshedTicket.providerId,
            modelId: refreshedTicket.modelId,
            effectiveModelLabel: refreshedTicket.modelId || "默认模型",
            modelTier: refreshedTicket.modelTier ?? "t2",
            title: `启动 ${refreshedTicket.roleLabel}：${refreshedTicket.title}`,
            detailMd: `会话 ${sid} @ ${workerCwd}`,
            status: "running",
          });
          this.projectTicketState(ticket.id);
        },
        onUpdate: (ev) => {
          const tracked = this.activityTracker.onEvent(ticket.id, ev);
          this.workerStreams.onAcpEvent(
            ticket.projectId,
            ticket.id,
            assignment.id,
            ev,
            tracked.activity,
          );
          if (tracked.loopDetected) {
            const loopTitle =
              tracked.loopDetected.kind === "file_edit_thrash"
                ? `单文件反复改写震荡预警 (${tracked.loopDetected.streak}x)`
                : tracked.loopDetected.kind === "prolonged_no_progress"
                  ? `长时间无工具推进预警 (${tracked.loopDetected.streak}x)`
                  : `工具连续失败预警 (${tracked.loopDetected.streak}x)`;
            recordExecutionEvent(this.deps.db, {
              projectId: ticket.projectId,
              capsuleMessageId: this.getTicketCapsuleId(ticket.id),
              jobId: ticket.id,
              kind: "watchdog_probe",
              fromNodeId: "coordinator",
              toNodeId: `worker:${ticket.id}`,
              actorRole: "监督",
              agentId: refreshedTicket.providerId,
              modelId: refreshedTicket.modelId,
              effectiveModelLabel: refreshedTicket.modelId || "默认模型",
              title: loopTitle,
              detailMd: tracked.loopDetected.toolTitle,
              status: "warning",
            });
            if (
              tracked.loopDetected.kind === "file_edit_thrash" &&
              tracked.loopDetected.targetFile
            ) {
              try {
                this.harness.analyzeTicketReworkAndPropose(ticket.projectId, {
                  ticketId: ticket.id,
                  title: ticket.title,
                  kind: "protected_path",
                  protectedPath: tracked.loopDetected.targetFile,
                  rationale: `工单 [${ticket.id}] 连续 ${tracked.loopDetected.streak} 次修改 \`${tracked.loopDetected.targetFile}\` 引发震荡，建议审核是否将其加入 protected_paths。`,
                });
              } catch {}
            }
            const loopActionText =
              tracked.loopDetected.kind === "file_edit_thrash"
                ? `连续修改震荡 ${tracked.loopDetected.streak} 次`
                : tracked.loopDetected.kind === "prolonged_no_progress"
                  ? `长时间无推进 (${tracked.loopDetected.streak} 次)`
                  : `已连续失败 ${tracked.loopDetected.streak} 次`;
            this.insertDispatchMessage(ticket.projectId, {
              role: "dispatcher",
              kind: "text",
              contentMd: `注意：工单 [${ticket.id}]（「${ticket.title}」）的工具 \`${tracked.loopDetected.toolTitle}\` ${loopActionText}。系统未自动终止该 Worker，如需干预可在右侧抽屉发送插话指令或手动停止。`,
              status: "sent",
              payload: {
                ticketId: ticket.id,
                loopWarning: true,
                loopKind: tracked.loopDetected.kind,
                toolTitle: tracked.loopDetected.toolTitle,
                streak: tracked.loopDetected.streak,
              },
            });
            lastLiveBroadcastAt = Date.now();
            this.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
          }

          if (tracked.changed) {
            notifyLiveLogUpdate();
          }
        },
      });
      const postTurnTicket = this.engine.getTicket(ticket.id);
      this.workerStreams.flushActiveTurn(
        refreshedTicket.projectId,
        ticket.id,
        assignment.id,
        handle.text,
        this.activityTracker.get(ticket.id),
        {
          settleRunningToolsAs:
            postTurnTicket?.status === "failed" ||
            postTurnTicket?.status === "stopped" ||
            postTurnTicket?.status === "blocked"
              ? "failed"
              : "completed",
        },
      );

      const effectiveSessionId = sessionId ?? handle.sessionId;
      if (this.closed) {
        this.activityTracker.clear(ticket.id);
        this.slots.release(ticket.id);
        if (effectiveSessionId) {
          this.activeSessionTokens.delete(effectiveSessionId);
          await this.driver.stopSession(effectiveSessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        throw new EffectShutdownAbortError("Server shutting down");
      }
      if (staleLaunchAborted) {
        this.activityTracker.clear(ticket.id);
        this.slots.release(ticket.id);
        if (effectiveSessionId) {
          this.activeSessionTokens.delete(effectiveSessionId);
          await this.driver.stopSession(effectiveSessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        return;
      }
      if (!sessionId && effectiveSessionId) {
        const markedFallback = this.engine.markAssignmentRunning(
          ticket.id,
          assignment.id,
          effectiveSessionId,
        );
        if (!markedFallback) {
          this.activityTracker.clear(ticket.id);
          this.slots.release(ticket.id);
          await this.driver.stopSession(effectiveSessionId).catch(() => undefined);
          if (workerToken) {
            this.mcpGateway.revokeToken(workerToken);
            workerToken = "";
          }
          return;
        }
        sessionId = effectiveSessionId;
        this.activeSessionTokens.set(sessionId, workerToken);
        this.activityTracker.start(ticket.id);
        this.engine.markInputsDelivered(ticket.id, pendingIds);
        this.workerStreams.updateDeliveryStatusByTriggers(
          refreshedTicket.projectId,
          ticket.id,
          pendingInputs.map((i) => i.triggerId),
          "delivered",
        );
      }
      if (handle.modelId?.trim()) {
        this.deps.db
          .prepare(
            "UPDATE orca_worker_jobs SET runtime_detected_model = ?, updated_at = ? WHERE id = ?",
          )
          .run(handle.modelId.trim(), Date.now(), ticket.id);
      }

      const currentAfterTurn = this.engine.getTicket(ticket.id);
      if (
        currentAfterTurn &&
        currentAfterTurn.activeAssignmentId !== assignment.id
      ) {
        if (effectiveSessionId) {
          this.activeSessionTokens.delete(effectiveSessionId);
          await this.driver
            .stopSession(effectiveSessionId)
            .catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        return;
      }

      let after = this.engine.getTicket(ticket.id);
      const hasPendingHumanFollowUp =
        this.interruptedForSteerTickets.has(ticket.id) ||
        this.activeDeliverInputTickets.has(ticket.id) ||
        this.engine.listPendingInputs(ticket.id).length > 0;
      if (after && after.status === "running" && hasPendingHumanFollowUp) {
        this.interruptedForSteerTickets.delete(ticket.id);
        this.effects.rescheduleDueNow("deliver_input", ticket.id);
        this.effects.kick();
        this.projectTicketState(ticket.id);
        return;
      }

      if (after && after.status === "running") {
        // Silent-exit guard: preserve underlying follow-up error instead of swallowing it
        let followUpErr: unknown = null;
        try {
          const liveOutputLanguage = this.readSettingsSnapshot().outputLanguage;
          await this.driver.sendPrompt(
            effectiveSessionId,
            [
              "注意：你已结束本轮输出但未调用收尾 MCP 工具。请立即提交更改并调用 `worker_request_merge`（隔离分支）或 `worker_report(state='ready'|'failed', summary=...)`。",
              buildOutputLanguageReminder(liveOutputLanguage),
            ].join("\n"),
          );
        } catch (err) {
          followUpErr = err;
        }
        after = this.engine.getTicket(ticket.id);
        if (after && after.status === "running") {
          const failureErr =
            followUpErr ??
            new Error(
              "Silent exit after reminder: Worker exited silently without reporting completion via MCP",
            );
          await this.handleWorkerFailure(
            ticket.id,
            effectiveSessionId,
            workerToken,
            failureErr,
            settings,
            assignment.id,
          );
          workerToken = "";
          return;
        }
      }

      if (
        after &&
        after.status !== "running" &&
        after.status !== "waiting_human"
      ) {
        this.activityTracker.clear(ticket.id);
        if (effectiveSessionId) {
          this.activeSessionTokens.delete(effectiveSessionId);
          await this.driver.stopSession(effectiveSessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
      } else if (after && after.status === "running") {
        this.projectTicketState(ticket.id);
      }
    } catch (err) {
      if (err instanceof EffectShutdownAbortError || this.closed) {
        this.workerStreams.flushActiveTurn(
          ticket.projectId,
          ticket.id,
          assignment.id,
          null,
          this.activityTracker.get(ticket.id),
          { settleRunningToolsAs: "failed" },
        );
        this.activityTracker.clear(ticket.id);
        this.slots.release(ticket.id);
        if (sessionId) {
          this.activeSessionTokens.delete(sessionId);
          await this.driver.stopSession(sessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        throw err instanceof EffectShutdownAbortError
          ? err
          : new EffectShutdownAbortError("Server shutting down");
      }
      if (err instanceof EffectLaterError) {
        this.activityTracker.clear(ticket.id);
        this.slots.release(ticket.id);
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
        }
        throw err;
      }
      if (staleLaunchAborted) {
        this.activityTracker.clear(ticket.id);
        this.slots.release(ticket.id);
        if (sessionId) {
          this.activeSessionTokens.delete(sessionId);
          await this.driver.stopSession(sessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
        }
        return;
      }
      const afterErr = this.engine.getTicket(ticket.id);
      if (afterErr && afterErr.activeAssignmentId !== assignment.id) {
        if (sessionId) {
          this.activeSessionTokens.delete(sessionId);
          await this.driver.stopSession(sessionId).catch(() => undefined);
        }
        if (workerToken) {
          this.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        return;
      }
      const interruptedForSteer =
        sessionId &&
        afterErr &&
        afterErr.status === "running" &&
        (this.interruptedForSteerTickets.has(ticket.id) ||
          this.activeDeliverInputTickets.has(ticket.id) ||
          this.engine.listPendingInputs(ticket.id).length > 0);
      if (interruptedForSteer) {
        this.interruptedForSteerTickets.delete(ticket.id);
        this.effects.rescheduleDueNow("deliver_input", ticket.id);
        this.effects.kick();
        this.projectTicketState(ticket.id);
        return;
      }
      await this.handleWorkerFailure(
        ticket.id,
        sessionId,
        workerToken,
        err,
        this.readSettingsSnapshot(),
        assignment.id,
      );
      }
    } finally {
      if (enteredConcurrentReadOnly) {
        this.concurrentReadOnlyTickets.delete(ticket.id);
      }
      if (acquiredSerialLease) {
        this.releaseSerialSharedLease(ticket.projectId, ticket.id);
      }
    }
  }

  private async handleDeliverInputEffect(ticketId: string): Promise<void> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || !ticket.activeAssignmentId) return;
    if (
      ticket.endedAt != null ||
      ticket.status === "stopped" ||
      ticket.status === "merged" ||
      ticket.status === "ready_to_merge" ||
      ticket.status === "merging" ||
      ticket.status === "merge_blocked"
    ) {
      return;
    }

    const pending = this.engine.listPendingInputs(ticketId);
    if (pending.length === 0) return;

    const asg = this.engine.getAssignment(ticket.activeAssignmentId);
    if (
      !asg ||
      asg.status === "completed" ||
      asg.status === "stopped" ||
      asg.status === "failed"
    ) {
      return;
    }
    if (!asg.driverSessionId) {
      throw new EffectLaterError(50, "Worker session still initializing");
    }

    const inputIds = pending.map((i) => i.id);
    const triggerIds = pending.map((i) => i.triggerId);
    this.ensureInputsRecordedInStream(ticket.projectId, ticketId, asg.id, pending);
    const followUpImages = this.attachments.listPromptImagesForTriggers(
      ticket.projectId,
      triggerIds,
    );
    if (followUpImages.length > 0) {
      const deliverSettings = this.readSettingsSnapshot();
      const rawProvList =
        this.driver.getCachedProviders?.() ??
        this.lastKnownProviders ??
        (await this.driver.listProviders(false).catch(() => []));
      const anyHasModels = rawProvList.some(
        (p) => Array.isArray(p.models) && p.models.length > 0,
      );
      if (anyHasModels) {
        const effModelForVision = await this.resolveEffectiveModelId(
          ticket.providerId,
          ticket.modelId,
        );
        const visionCheck = await this.resolveCapabilityDispatch({
          settings: deliverSettings,
          request: {
            activity: ticket.activityId ?? "code_build",
            difficulty: ticket.taskDifficulty ?? "medium",
            requiredCapabilities: ticket.requiredCapabilities ?? [],
            phase: "initial",
            contextHints: {
              hasImages: true,
              explicitOverride: {
                providerId: ticket.providerId,
                modelId: effModelForVision ?? "",
              },
            },
            strictExplicitOverride: true,
          },
        });
        if (!visionCheck.resolved) {
          const { visitedPools, handoffCount } = this.collectTicketVisitedPools(ticketId);
          const fo = await this.resolveFailoverForTarget({
            currentProviderId: ticket.providerId,
            currentModelId: effModelForVision,
            currentEffort: ticket.modelEffort ?? null,
            activity: ticket.activityId,
            difficulty: ticket.taskDifficulty,
            requiredCapabilities: ticket.requiredCapabilities,
            hasImages: true,
            taskType: ticket.taskType ?? "coding",
            ticketModelTier: ticket.modelTier,
            settings: deliverSettings,
            visitedPools,
            handoffCount,
          });
          this.clearWaitingHumanTimer(ticketId);
          this.activityTracker.clear(ticketId);
          if (asg.driverSessionId) {
            this.activeSessionTokens.delete(asg.driverSessionId);
            await this.driver.stopSession(asg.driverSessionId).catch(() => undefined);
          }
          if (fo.switched) {
            const inter = this.recordAndAnnounceWorkerHandoff({
              ticket,
              fromAssignmentId: asg.id,
              fromProviderId: ticket.providerId,
              fromModelId: effModelForVision,
              toProviderId: fo.providerId,
              toModelId: fo.modelId,
              toTier: fo.modelTier,
              reason: "capability_reroute:vision",
              detailText: `追单附带图片，当前模型不支持视觉能力，自动交接至视觉模型：${ticket.providerId}${effModelForVision ? ` / ${effModelForVision}` : ""} → ${fo.providerId} / ${fo.modelId}`,
              dispatchDecision: fo.dispatchDecision ?? null,
            });
            const nextReqCaps = Array.from(
              new Set<ModelCapabilityId>([
                ...(ticket.requiredCapabilities ?? []),
                "vision",
              ]),
            );
            this.engine.failoverTicket(ticketId, {
              providerId: fo.providerId,
              modelId: fo.modelId,
              modelEffort: fo.modelEffort ?? null,
              modelTier: fo.modelTier,
              requiredCapabilities: nextReqCaps,
              dispatchDecision: fo.dispatchDecision ?? null,
              reason: "追单附带图片需要 vision 视觉能力，已切换至视觉模型继续处理",
              isCrossCliHandoff: fo.providerId !== ticket.providerId,
              handoffInteractionId: inter.id,
            });
            this.effects.kick();
            this.projectTicketState(ticketId);
            return;
          }
          if (fo.dispatchDecision) {
            this.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
          }
          this.slots.release(ticketId);
          this.engine.workerReport(ticketId, {
            state: "failed",
            summary: fo.userMessage,
          });
          this.recordTerminalFailureArtifacts(
            ticket.projectId,
            ticketId,
            ticket,
            "failed",
            fo.userMessage,
            "terminal_failure",
          );
          this.projectTicketState(ticketId);
          return;
        }
      }
    }
    const formattedLines = pending.map(
      (inp) => `[triggerId=${inp.triggerId}] (${inp.kind}): ${inp.text}`,
    );
    if (pending.some((inp) => inp.fromHuman)) {
      formattedLines.push(
        "（制作人在实时会话中发来直接消息，请先在对话中清晰回应制作人的提问/要求，然后继续推进并完成本工单；若需要制作人进一步拍板请调用 worker_report(state='blocked', humanAction=...)；全部完成后调用收尾 MCP 工具。）",
      );
    }
    if (followUpImages.length > 0) {
      formattedLines.push(
        "附带图片（只读路径）：",
        ...followUpImages.map(
          (img) =>
            `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
        ),
      );
    }
    formattedLines.push(
      buildOutputLanguageReminder(this.readSettingsSnapshot().outputLanguage),
    );
    const formatted = formattedLines.join("\n\n");
    const inputIdSet = new Set(inputIds);
    let dispatched = false;
    this.activeDeliverInputTickets.add(ticketId);
    this.workerStreams.beginTurn(ticketId);
    try {
      const promptRes = await this.driver.sendPrompt(asg.driverSessionId, formatted, {
        ...(followUpImages.length > 0 ? { images: followUpImages } : {}),
        shouldSkip: () => {
          const curTicket = this.engine.getTicket(ticketId);
          if (
            !curTicket ||
            curTicket.endedAt != null ||
            curTicket.activeAssignmentId !== asg.id ||
            (curTicket.status !== "running" && curTicket.status !== "waiting_human")
          ) {
            return true;
          }
          const stillPending = this.engine.listPendingInputs(ticketId);
          return !stillPending.some((inp) => inputIdSet.has(inp.id));
        },
        onDispatched: () => {
          dispatched = true;
          this.engine.markInputsDelivered(ticketId, inputIds);
          this.workerStreams.updateDeliveryStatusByTriggers(
            ticket.projectId,
            ticketId,
            triggerIds,
            "delivered",
          );
        },
      });
      if (promptRes?.stopReason === "skipped") {
        return;
      }
      if (this.closed) {
        if (dispatched) {
          this.engine.markInputsUndelivered(ticketId, inputIds);
        }
        this.workerStreams.flushActiveTurn(
          ticket.projectId,
          ticketId,
          asg.id,
          promptRes?.text ?? null,
          this.activityTracker.get(ticketId),
          { settleRunningToolsAs: "failed" },
        );
        throw new EffectShutdownAbortError("Server shutting down");
      }
      if (!dispatched) {
        this.engine.markInputsDelivered(ticketId, inputIds);
        this.workerStreams.updateDeliveryStatusByTriggers(
          ticket.projectId,
          ticketId,
          triggerIds,
          "delivered",
        );
      }
      this.workerStreams.flushActiveTurn(
        ticket.projectId,
        ticketId,
        asg.id,
        promptRes?.text ?? null,
        this.activityTracker.get(ticketId),
        { settleRunningToolsAs: "completed" },
      );
      const afterSend = this.engine.getTicket(ticketId);
      if (!afterSend || afterSend.status === "stopped" || afterSend.status === "merged") {
        return;
      }
      this.projectTicketState(ticketId);
    } catch (err) {
      if (err instanceof EffectShutdownAbortError || this.closed) {
        if (dispatched) {
          this.engine.markInputsUndelivered(ticketId, inputIds);
        }
        this.workerStreams.flushActiveTurn(
          ticket.projectId,
          ticketId,
          asg.id,
          null,
          this.activityTracker.get(ticketId),
          { settleRunningToolsAs: "failed" },
        );
        throw err instanceof EffectShutdownAbortError
          ? err
          : new EffectShutdownAbortError("Server shutting down");
      }
      const latest = this.engine.getTicket(ticketId);
      const latestAsg = this.engine.getAssignment(asg.id);
      if (
        !latest ||
        latest.endedAt != null ||
        latest.status === "stopped" ||
        latest.status === "merged" ||
        latest.status === "ready_to_merge" ||
        latest.status === "merging" ||
        latest.status === "merge_blocked" ||
        (latest.activeAssignmentId && latest.activeAssignmentId !== asg.id) ||
        latestAsg?.status === "completed"
      ) {
        return;
      }

      const errMsg = err instanceof Error ? err.message : String(err);
      this.workerStreams.flushActiveTurn(
        latest.projectId,
        ticketId,
        asg.id,
        null,
        this.activityTracker.get(ticketId),
        { settleRunningToolsAs: "failed" },
      );

      const deliverSettings = this.readSettingsSnapshot();
      const effectiveWorkerModelForCheck = await this.resolveEffectiveModelId(
        latest.providerId,
        latest.modelId,
      );
      const deliverPoolId = this.extractPoolIdForTarget(
        latest.providerId,
        effectiveWorkerModelForCheck,
        errMsg,
      );
      const deliverRecovery =
        classifyFailure(errMsg) === "quota_exhausted"
          ? {
              action: "failover_quota" as const,
              resetHint: parseQuotaResetHint(errMsg).resetHint,
              suggestedCooldownMs: parseQuotaResetHint(errMsg).suggestedCooldownMs,
            }
          : await evaluateRecoveryDecision({
              key: `deliver:${ticketId}`,
              rateLimitKey: this.quotaCooldowns.buildPoolKey(latest.providerId, deliverPoolId),
              errorMessage: errMsg,
              tracker: this.recoveryTracker,
              connectivityProbe: this.connectivityProbe,
              maxAutoHealRounds: 0,
              treatRepeatedRateLimitAsCooldown:
                deliverSettings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
            });
      if (deliverRecovery.action === "failover_quota") {
        const effectiveWorkerModel = effectiveWorkerModelForCheck;
        const poolId = deliverPoolId;
        this.quotaCooldowns.markPoolExhausted({
          providerId: latest.providerId,
          poolId,
          lastError: errMsg,
          resetHint: deliverRecovery.resetHint,
          cooldownMs: deliverRecovery.suggestedCooldownMs,
          source: "runtime_error",
        });
        const { visitedPools, handoffCount } = this.collectTicketVisitedPools(ticketId);
        visitedPools.add(this.quotaCooldowns.buildPoolKey(latest.providerId, poolId));
        const fo = await this.resolveFailoverForTarget({
          currentProviderId: latest.providerId,
          currentModelId: effectiveWorkerModel,
          currentEffort: latest.modelEffort ?? null,
          activity: latest.activityId,
          difficulty: latest.taskDifficulty,
          requiredCapabilities: latest.requiredCapabilities,
          hasImages: followUpImages.length > 0,
          taskType: latest.taskType ?? "coding",
          ticketModelTier: latest.modelTier,
          settings: deliverSettings,
          visitedPools,
          handoffCount,
        });

        if (fo.switched && fo.mode === "same_cli_hot_switch" && this.driver.switchSessionModel) {
          const hotSwitched = await this.driver
            .switchSessionModel(asg.driverSessionId, fo.modelId, fo.modelEffort ?? null)
            .catch(() => false);
          if (hotSwitched) {
            this.engine.updateAssignmentModel(
              ticketId,
              asg.id,
              fo.modelId,
              fo.modelTier,
              fo.modelEffort,
            );
            if (fo.dispatchDecision) {
              this.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
            }
            const inter = this.recordAndAnnounceWorkerHandoff({
              ticket: latest,
              fromAssignmentId: asg.id,
              fromProviderId: latest.providerId,
              fromModelId: latest.modelId,
              toProviderId: fo.providerId,
              toModelId: fo.modelId,
              toTier: fo.modelTier,
              reason: `quota_exhausted:${deliverRecovery.resetHint ?? "limit"}`,
              detailText: `同 CLI 会话内无损热切换模型：${latest.providerId}${latest.modelId ? ` / ${latest.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
              dispatchDecision: fo.dispatchDecision ?? null,
            });
            attachTargetAssignmentToInteraction(this.deps.db, inter.id, {
              toAssignmentId: asg.id,
            });
            try {
              const retryPromptRes = await this.driver.sendPrompt(
                asg.driverSessionId,
                formatted,
                {
                  ...(followUpImages.length > 0 ? { images: followUpImages } : {}),
                  onDispatched: () => {
                    dispatched = true;
                    this.engine.markInputsDelivered(ticketId, inputIds);
                    this.workerStreams.updateDeliveryStatusByTriggers(
                      latest.projectId,
                      ticketId,
                      triggerIds,
                      "delivered",
                    );
                  },
                },
              );
              this.workerStreams.flushActiveTurn(
                latest.projectId,
                ticketId,
                asg.id,
                retryPromptRes?.text ?? null,
                this.activityTracker.get(ticketId),
                { settleRunningToolsAs: "completed" },
              );
              this.projectTicketState(ticketId);
              return;
            } catch {
              // Fall through to full failover / termination below if secondary model also fails
            }
          }
        }

        if (dispatched) {
          this.engine.markInputsUndelivered(ticketId, inputIds);
        }
        this.clearWaitingHumanTimer(ticketId);
        this.activityTracker.clear(ticketId);
        if (asg.driverSessionId) {
          this.activeSessionTokens.delete(asg.driverSessionId);
          await this.driver.stopSession(asg.driverSessionId).catch(() => undefined);
        }

        if (fo.switched) {
          const inter = this.recordAndAnnounceWorkerHandoff({
            ticket: latest,
            fromAssignmentId: asg.id,
            fromProviderId: latest.providerId,
            fromModelId: latest.modelId,
            toProviderId: fo.providerId,
            toModelId: fo.modelId,
            toTier: fo.modelTier,
            reason: `quota_exhausted:${deliverRecovery.resetHint ?? "limit"}`,
            detailText: `订阅额度达上限，追单自动交接：${latest.providerId}${latest.modelId ? ` / ${latest.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
            dispatchDecision: fo.dispatchDecision ?? null,
          });
          this.engine.failoverTicket(ticketId, {
            providerId: fo.providerId,
            modelId: fo.modelId,
            modelEffort: fo.modelEffort ?? null,
            modelTier: fo.modelTier,
            dispatchDecision: fo.dispatchDecision ?? null,
            reason: errMsg,
            isCrossCliHandoff: fo.providerId !== latest.providerId,
            handoffInteractionId: inter.id,
          });
          this.projectTicketState(ticketId);
          return;
        }

        this.slots.release(ticketId);
        this.engine.workerReport(ticketId, {
          state: "failed",
          summary: fo.userMessage,
        });
        this.recordTerminalFailureArtifacts(
          latest.projectId,
          ticketId,
          latest,
          "failed",
          fo.userMessage,
          "quota_exhausted",
        );
        this.projectTicketState(ticketId);
        return;
      }

      if (dispatched) {
        this.engine.markInputsUndelivered(ticketId, inputIds);
      }
      this.clearWaitingHumanTimer(ticketId);
      this.engine.retryTicket(ticketId, { priorityHuman: true });
      this.projectTicketState(ticketId);
    } finally {
      this.activeDeliverInputTickets.delete(ticketId);
    }
  }

  private async handleMergeTicketEffect(
    projectId: string,
    ticketId: string,
  ): Promise<void> {
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    const existingTicket = this.engine.getTicket(ticketId);
    if (
      !existingTicket ||
      existingTicket.status === "merged" ||
      existingTicket.status === "stopped" ||
      existingTicket.status === "merge_blocked"
    ) {
      return;
    }
    const project = this.deps.projectService.requireProjectById(projectId);
    const projectRoot = this.resolveProjectRoot(projectId);
    const settings = this.readSettingsSnapshot();

    if (!projectRoot) {
      this.engine.markTicketMergeBlocked(ticketId, "未绑定本地 Git 工作目录");
      this.projectTicketState(ticketId);
      return;
    }

    const lanePolicy = resolveLaneExecutionPolicy({
      lane: existingTicket.intentLane ?? "L1_fast",
      trustLevel: settings.trustLevel,
      taskType: existingTicket.taskType ?? "coding",
      modelFallbackPolicy: settings.modelFallbackPolicy,
      mergeAutoL0: settings.mergeAutoL0,
    });
    const isWorktreeTicket =
      existingTicket.workspaceMode === "isolated_worktree" ||
      Boolean(existingTicket.branchName);
    const reviewCwd = isWorktreeTicket ? existingTicket.worktreePath : projectRoot;

    // Graded intent-anchored pre-merge blind review (runs for both isolated_worktree and serial_shared when enabled)
    if (
      lanePolicy.shouldRunBlindReview &&
      reviewCwd &&
      fs.existsSync(reviewCwd)
    ) {
      const snap = collectWorktreeGitSnapshot(
        reviewCwd,
        existingTicket.baseGitRef,
      );
      const reviewInteractions = listTicketInteractions(this.deps.db, ticketId).filter(
        (i) => i.kind === "review",
      );
      const alreadyReviewedCurrentSha =
        isWorktreeTicket &&
        Boolean(snap.headSha) &&
        reviewInteractions.some((r) => {
          if (r.gitSha !== snap.headSha) return false;
          try {
            const p = JSON.parse(r.summaryJson || "{}") as Record<string, unknown>;
            return p.verdict === "approve" || r.reason === "auto_pre_merge_review_passed";
          } catch {
            return false;
          }
        });
      if (!alreadyReviewedCurrentSha && (snap.commitLog.length > 0 || snap.statusShort.length > 0)) {
        try {
          const reviewRes = await this.handleWorkerRequestReview({
            projectId,
            ticketId,
            automaticPreMerge: true,
          });
          const rejected =
            reviewRes.verdict === "block" ||
            (reviewRes.verdict === "request_changes" &&
              (reviewRes.severity === "p1" || reviewRes.severity === "hard_fail"));
          if (rejected) {
            const findingLines = reviewRes.findings
              .map(
                (f) =>
                  `- [${f.severity}]${f.file ? ` (${f.file})` : ""} ${f.issue}${f.suggestion ? ` — 建议：${f.suggestion}` : ""}`,
              )
              .join("\n");
            const feedbackMd = [
              `[合入前异构盲审拦截 | 审查者：${reviewRes.reviewerProviderId}${reviewRes.reviewerModelId ? ` / ${reviewRes.reviewerModelId}` : ""} | verdict=${reviewRes.verdict} (${reviewRes.severity})]`,
              reviewRes.summary,
              ...(findingLines ? ["", "缺陷明细：", findingLines] : []),
            ].join("\n");

            const priorRejections = reviewInteractions.filter(
              (r) => r.reason === "auto_pre_merge_review_rejected",
            ).length;
            if (priorRejections > 0) {
              try {
                this.harness.analyzeTicketReworkAndPropose(projectId, {
                  ticketId,
                  title: existingTicket.title,
                  kind: "taste_profile",
                  rule: `交付前需先满足：${reviewRes.findings[0]?.issue ?? reviewRes.summary}`,
                  rationale: `工单 [${ticketId}] 连续被异构盲审退回，建议将此约束沉淀入项目品味档案。`,
                });
              } catch {}
            }
            if (priorRejections === 0) {
              this.engine.requeueTicketForReviewFix(ticketId, feedbackMd);
              this.projectTicketState(ticketId);
              return;
            }
            this.engine.markTicketMergeBlocked(ticketId, feedbackMd);
            this.projectTicketState(ticketId);
            return;
          }
        } catch (reviewErr) {
          const skipReason =
            reviewErr instanceof Error ? reviewErr.message : String(reviewErr);
          this.workerStreams.recordSystemEvent({
            projectId,
            ticketId,
            assignmentId: existingTicket.activeAssignmentId,
            subject: "review_skipped",
            body: `合入前异构盲审已跳过（未静默降级）：${skipReason}`,
          });
          // Non-fatal if no heterogeneous reviewer is available online; proceed to deterministic gate
        }
      }
    }

    if (!isWorktreeTicket) {
      const gateReport = await runDeterministicPostGateAsync({
        workspaceRoot: projectRoot,
        gateConfigRoot: projectRoot,
        engineType: project.engineType,
        protectedPaths: existingTicket.sprintContract?.protectedPaths,
        baseGitRef: existingTicket.baseGitRef,
        jobStartedAt: existingTicket.createdAt,
        jobCreatedAt: existingTicket.createdAt,
        roleLabel: "code",
        deliverablesCount: 1,
      });
      if (gateReport.status === "failed") {
        const failedDetail = gateReport.checks
          .filter((c) => !c.ok)
          .map((c) => `- ${c.name}: ${c.detail}`)
          .join("\n");
        const reason = `确定性门禁拦截（串行共享区）：\n${failedDetail || "检查未通过"}`;
        this.engine.markTicketMergeBlocked(ticketId, reason);
        this.emitSerialMergeDecisionCard(
          projectId,
          existingTicket,
          reason,
        );
        this.projectTicketState(ticketId);
        return;
      }
      if (lanePolicy.requireMergeApproval) {
        const question = `串行工单「${existingTicket.title}」已通过自动检查，当前信任级别要求你拍板确认合入生效。`;
        this.engine.markTicketMergeBlocked(ticketId, question);
        this.emitSerialMergeDecisionCard(
          projectId,
          existingTicket,
          question,
        );
        this.projectTicketState(ticketId);
        return;
      }
      this.completeSerialSharedMerge(projectId, existingTicket);
      return;
    }

    this.mergeQueue.enqueueMerge(ticketId, {
      requireApproval: lanePolicy.requireMergeApproval,
      strategy: settings.mergeStrategy,
    });

    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    let result: MergeQueueItem;
    try {
      result = await this.mergeQueue.processTicketMerge(ticketId, {
        projectRoot,
        engineType: project.engineType,
        runIntegrator: (ctx) => this.runIntegratorSession(projectId, ctx),
        isMainWorkspaceBusy: () => this.serialSharedLeases.has(projectId),
        onMergeStageChange: this.createMergeStageObserver(projectId, ticketId),
      });
    } catch (err) {
      if (err instanceof EffectShutdownAbortError || this.closed) {
        throw err instanceof EffectShutdownAbortError
          ? err
          : new EffectShutdownAbortError("Server shutting down");
      }
      throw err;
    }
    if (this.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }

    this.finalizeMergeOutcome(projectId, ticketId, result);
  }

  private hasIdenticalPendingMergeCard(
    projectId: string,
    ticketId: string,
    question: string,
  ): boolean {
    const rows = this.deps.db
      .prepare(
        `SELECT payload_json
         FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .all(projectId) as Array<{ payload_json: string }>;
    for (const row of rows) {
      try {
        const p = JSON.parse(row.payload_json) as Record<string, unknown>;
        if (
          p.ticketId === ticketId &&
          p.mergeQueueDecision === true &&
          p.question === question
        ) {
          return true;
        }
      } catch {}
    }
    return false;
  }

  private createMergeStageObserver(
    projectId: string,
    ticketId: string,
  ): (ev: MergeStageProgressEvent) => void {
    return (ev) => {
      const attempt = ev.attempt ?? 1;
      const stageHeadline =
        ev.stage === "rebasing"
          ? "合并队列: 正在同步主干并自动合入"
          : ev.stage === "gate_checking"
            ? "合并门禁: 正在校验构建与类型检查"
            : ev.escalated
              ? ev.conflictingFiles.length > 0
                ? `L1 升档整合: 正在消解 ${ev.conflictingFiles.length} 个冲突文件（第 ${attempt} 轮）`
                : `L1 升档整合: 正在修复门禁问题（第 ${attempt} 轮）`
              : ev.conflictingFiles.length > 0
                ? `L1 合并整合: 正在自动消解 ${ev.conflictingFiles.length} 个冲突文件（第 ${attempt} 轮）`
                : `L1 合并整合: 正在自动修复门禁问题（第 ${attempt} 轮）`;

      const activity = this.activityTracker.setStageActivity(
        ticketId,
        "tool_running",
        stageHeadline,
      );
      const conflictSuffix =
        ev.conflictingFiles.length > 0
          ? `\n冲突文件：${ev.conflictingFiles.slice(0, 6).join("、")}${ev.conflictingFiles.length > 6 ? ` 等 ${ev.conflictingFiles.length} 个` : ""}`
          : "";
      const activeAsgId = this.engine.getTicket(ticketId)?.activeAssignmentId ?? null;
      this.workerStreams.recordSystemEvent({
        projectId,
        ticketId,
        assignmentId: activeAsgId,
        subject: "merge_progress",
        body: `${ev.detail}${conflictSuffix}`,
        liveActivity: activity,
      });
      this.projectTicketState(ticketId);
    };
  }

  private finalizeMergeOutcome(
    projectId: string,
    ticketId: string,
    result: MergeQueueItem,
  ): void {
    const t = this.engine.getTicket(ticketId);
    const capId = this.getTicketCapsuleId(ticketId);

    if (
      result.status === "merged" ||
      result.status === "needs_human" ||
      result.status === "discarded"
    ) {
      this.activityTracker.clear(ticketId);
      this.lastIntegratorTargetByTicket.delete(ticketId);
    }

    if (result.status === "merged" && t) {
      this.recoveryTracker.clear(ticketId);
      supersedePendingDecisionCards(this.deps.db, projectId, {
        ticketId,
        reason: "工单已成功合入主干",
      });
      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: capId,
        jobId: ticketId,
        kind: "gate_checked",
        fromNodeId: `worker:${ticketId}`,
        toNodeId: "coordinator",
        actorRole: t.roleLabel,
        agentId: t.providerId,
        modelId: t.modelId,
        effectiveModelLabel: t.modelId || "默认模型",
        title: `门禁通过 (${result.tier})`,
        detailMd: `Commit ${(result.mergedCommitSha ?? "").slice(0, 8)}`,
        status: "passed",
      });
      const didEscalate = Boolean(
        result.resolutionAudit?.some((rec) => rec.escalated && rec.outcome === "resolved"),
      );
      const didDeterministic = Boolean(
        result.resolutionAudit?.some(
          (rec) => rec.stage === "l0_deterministic" && rec.outcome === "resolved",
        ),
      );
      const mergeOutcomeSummary = didEscalate
        ? `工单「${t.title}」已自动解决非功能冲突（L1 升档）并通过门禁验证合入主干（commit \`${(result.mergedCommitSha ?? "").slice(0, 8)}\`），临时 Worktree 已清理。`
        : didDeterministic
          ? `工单「${t.title}」已通过 L0 确定性自动消解非功能冲突并经门禁合入主干（commit \`${(result.mergedCommitSha ?? "").slice(0, 8)}\`），临时 Worktree 已清理。`
          : `工单「${t.title}」已通过 ${result.tier} 门禁验证并自动合入主干（commit \`${(result.mergedCommitSha ?? "").slice(0, 8)}\`），临时 Worktree 已清理。`;
      this.recordTicketCompletionAndMaybeSynthesizeOutcome(projectId, t, {
        title: `已合入主干：${t.title}`,
        detailMd: t.latestReport?.summary ?? "已完成并清理临时 Worktree",
        outcomeCardMd: mergeOutcomeSummary,
        payloadExtra: {
          mergeCommitSha: result.mergedCommitSha,
          tier: result.tier,
        },
      });
      this.evaluateAndEnqueueMergedHooks(projectId, t, result.mergedCommitSha);
    } else if (result.status === "needs_human" && t) {
      const conflictBrief = buildMergeConflictBrief({
        db: this.deps.db,
        projectId,
        ticket: t,
        mergeItem: result,
        projectRoot: this.resolveProjectRoot(projectId),
      });
      const question = conflictBrief.headline;
      const decisionTitle =
        conflictBrief.escalationReason === "functional_conflict"
          ? `功能冲突裁决：${t.title}`
          : conflictBrief.escalationReason === "unresolved_after_escalation"
            ? `升档后仍需协助：${t.title}`
            : conflictBrief.escalationReason === "locked_constraint_conflict"
              ? `锁定约束冲突：${t.title}`
              : `合并审批 / 冲突裁决：${t.title}`;
      const options =
        conflictBrief.escalationReason === "producer_approval_required"
          ? [
              { id: "approve_merge", label: "确认合入主干并清理 Worktree" },
              { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
              { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
            ]
          : [
              { id: "resolve_with_guidance", label: "按补充指引唤醒继续解决并自动合入" },
              { id: "approve_merge", label: "升档重试自动合入主干并清理 Worktree" },
              { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
              { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
            ];
      if (!this.hasIdenticalPendingMergeCard(projectId, ticketId, question)) {
        supersedePendingDecisionCards(this.deps.db, projectId, {
          ticketId,
          reason: "合并状态已更新",
        });
        const mergeDecisionMsgId = this.insertDispatchMessage(projectId, {
          role: "dispatcher",
          kind: "decision_card",
          contentMd: question,
          status: "pending_decision",
          payload: {
            ticketId,
            workerJobId: ticketId,
            mergeQueueDecision: true,
            conflictingFiles: result.conflictingFiles,
            worktreePath: t.worktreePath,
            mergeConflictBrief: conflictBrief,
            title: decisionTitle,
            question,
            options,
          },
        });
        if (t.originScope === "studio_global") {
          const projName =
            this.deps.projectService.getProjectById(projectId)?.name ?? projectId;
          mirrorProjectDecisionCardToGlobal(this.deps.db, {
            projectId,
            projectName: projName,
            projectMessageId: mergeDecisionMsgId,
            ticketId,
            title: decisionTitle,
            question,
            options,
            isMergeDecision: true,
            conflictingFiles: result.conflictingFiles,
            worktreePath: t.worktreePath,
            mergeConflictBrief: conflictBrief,
          });
        }
      }
    }

    this.projectTicketState(ticketId);
  }

  private readonly lastIntegratorTargetByTicket = new Map<
    string,
    IntegratorModelInfo
  >();

  private async runIntegratorSession(
    projectId: string,
    ctx: IntegratorContext,
    quotaRetryUsed = false,
  ): Promise<IntegratorResult> {
    const settings = this.readSettingsSnapshot();
    const providers = await this.driver.listProviders(false).catch(() => []);
    const usageSummary = this.usageSummaryProvider
      ? await this.usageSummaryProvider().catch(() => null)
      : null;
    const profilesByProvider = new Map<
      string,
      ReturnType<typeof resolveProviderFailoverProfile>
    >();
    for (const p of providers) {
      profilesByProvider.set(
        p.id,
        resolveProviderFailoverProfile(
          this.driver.getProviderDescriptor?.(p.id) ?? null,
          p.id,
        ),
      );
    }
    const previousTarget = this.lastIntegratorTargetByTicket.get(ctx.ticket.id) ?? null;
    const isEscalated = Boolean(ctx.escalated);
    const resolvedTarget = resolveIntegratorTarget({
      escalated: isEscalated,
      previousTarget,
      ticket: ctx.ticket,
      settings,
      providers,
      cooldowns: this.quotaCooldowns,
      usageSummary,
      profilesByProvider,
    });
    if (resolvedTarget.dispatchDecision) {
      this.engine.updateTicketDispatchDecision(
        ctx.ticket.id,
        resolvedTarget.dispatchDecision,
      );
    }
    const modelInfo: IntegratorModelInfo = {
      providerId: resolvedTarget.providerId,
      modelId: resolvedTarget.modelId,
      modelEffort: resolvedTarget.modelEffort,
      modelTier: resolvedTarget.modelTier,
      escalationBasis: resolvedTarget.escalationBasis,
    };
    this.lastIntegratorTargetByTicket.set(ctx.ticket.id, modelInfo);

    const integratorToken = this.mcpGateway.issueToken({
      role: "integrator",
      projectId,
      ticketId: ctx.ticket.id,
      allowedWorkspaceRoot: ctx.worktreePath,
    });
    const mcpHttpUrl = this.mcpGateway.getHttpMcpUrl(integratorToken);

    const relatedSummary = (() => {
      try {
        const mq = this.mergeQueue.getItem(ctx.ticket.id);
        if (!mq || ctx.conflictingFiles.length === 0) return "";
        const brief = buildMergeConflictBrief({
          db: this.deps.db,
          projectId,
          ticket: ctx.ticket,
          mergeItem: { ...mq, conflictingFiles: ctx.conflictingFiles },
          projectRoot: this.resolveProjectRoot(projectId),
        });
        if (brief.overlappingMergedTickets.length === 0) return "";
        return [
          "### 主干近期关联已合入工单（用于判断是否功能冲突或重复）",
          ...brief.overlappingMergedTickets
            .slice(0, 5)
            .map(
              (rel) =>
                `- ${rel.ticketId}（${rel.title}${rel.isLikelyDuplicate ? " · 疑似同主题重复" : ""}）：${rel.summary}`,
            ),
        ].join("\n");
      } catch {
        return "";
      }
    })();

    const roleHeading = isEscalated
      ? `你是专职合并整合者（L1 能力升档 Integrator Worker），第 ${ctx.attempt} 次尝试。`
      : `你是专职合并整合者（L1 Integrator Worker），第 ${ctx.attempt} 次尝试。`;

    const prompt = [
      roleHeading,
      ...(isEscalated && resolvedTarget.escalationBasis
        ? [`- 升档依据：${resolvedTarget.escalationBasis}`]
        : []),
      `- 执行阶段：${ctx.stage === "gate_fix" ? "合入门禁修复" : "Git 冲突消解"}`,
      `- 工单 [${ctx.ticket.id}]：${ctx.ticket.title}`,
      `- 授权范围（Mandate）：${ctx.ticket.mandate}`,
      `- 工作区（已隔离）：${ctx.worktreePath}`,
      `- 目标主干：${ctx.targetBranch}`,
      `- 冲突文件：${ctx.conflictingFiles.join(", ") || "（无，门禁未通过）"}`,
      `- 错误摘要：${ctx.conflictError}`,
      ...(ctx.producerGuidance
        ? ["", "## 制作人拍板指引（最高优先级，必须严格落实）", ctx.producerGuidance]
        : []),
      ...(ctx.previousAttemptSummary
        ? [
            "",
            "## 上一轮自动整合记录（请直接从卡点突破，勿重复无效操作）",
            `- 上一轮模型：${ctx.previousAttemptModel || "默认"}`,
            `- 上一轮结论/卡点：${ctx.previousAttemptSummary}`,
          ]
        : []),
      ...(ctx.migrationRenameHints && ctx.migrationRenameHints.length > 0
        ? [
            "",
            "## 检测到数据库迁移号撞车（含硬编码引用，请同步重命名并更新引用）",
            ...ctx.migrationRenameHints.map(
              (h) =>
                `- ${h.file} → ${h.suggestedName}（引用位置：${h.referencedIn.join("、")}）`,
            ),
          ]
        : []),
      ...(relatedSummary ? ["", relatedSummary] : []),
      "",
      "## 分类判定与解决铁律",
      "1. **非功能性冲突（默认必须自动解决保留双方功能）**：import 并集、路由/注册表/store/exports 双向追加、文档/日志并集、数据库迁移号顺延、简单类型/签名适配——请直接修复、清理全部冲突标记、跑通测试并 `git add` + `git commit`，随后调用 `integrator_report_resolved(summary, conflictCategory)`。",
      "2. **功能冲突（禁止盲目覆写，跳过升档直报制作人）**：仅当两侧修改在业务规则/交互行为/架构约束上确有互斥或二选一取舍（或同主题重复工单无法确定保留哪一版）时，调用 `integrator_escalate(reason, conflictType='functional_conflict', functionalConflictPoints=[...], recommendedAction=...)`。",
      "3. **非功能冲突但当前档位解决不了**：请传 `conflictType='needs_escalation'`（若已处于升档轮则传 `'technical_unresolved'`），并在 `attemptedSteps` 中如实写明已排查步骤与卡点。",
      "",
      buildOutputLanguageDirective(settings.outputLanguage, "integrator"),
      "",
      "请直接在该工作区内完成解决并确保无冲突标记。",
    ].join("\n");

    const completion = new Promise<IntegratorResult>((resolve) => {
      this.pendingIntegrators.set(ctx.ticket.id, resolve);
    });
    const integRecoveryKey = `integ:${ctx.ticket.id}`;
    let integratorSessionId: string | null = null;
    const modelTag = resolvedTarget.modelId
      ? `${resolvedTarget.providerId}/${resolvedTarget.modelId}${resolvedTarget.modelEffort ? ` · ${resolvedTarget.modelEffort}` : ""}`
      : resolvedTarget.providerId;

    try {
      if (this.recoveryTracker.get(integRecoveryKey)?.state === "waiting_network") {
        const preProbe = await this.connectivityProbe.check();
        if (!preProbe.reachable) {
          throw new Error(
            `network error: ${preProbe.detail ?? "connectivity probe unreachable"}`,
          );
        }
      }
      let lastIntegBroadcastAt = 0;
      const integratorPrompt = appendPluginMcpPromptHints(
        prompt,
        "integrator",
        this.mcpGateway.listAvailablePluginMcpServersForRole("integrator"),
      );
      const handle = await this.driver.startSession({
        projectId,
        role: "integrator",
        providerId: resolvedTarget.providerId,
        modelId: resolvedTarget.modelId,
        modelEffort: resolvedTarget.modelEffort ?? null,
        cwd: ctx.worktreePath,
        ticketId: ctx.ticket.id,
        initialPrompt: integratorPrompt,
        mcpToken: integratorToken,
        mcpHttpUrl,
        sandboxPolicy: {
          ...INTEGRATOR_SANDBOX_POLICY,
          allowedWorkspaceRoot: ctx.worktreePath,
        },
        onSessionCreated: (sid) => {
          integratorSessionId = sid;
        },
        onUpdate: (ev) => {
          const tracked = this.activityTracker.onEvent(ctx.ticket.id, ev);
          const stagePrefix = isEscalated ? "L1 升档消解" : "L1 冲突消解";
          if (
            tracked.activity.phase === "tool_running" &&
            tracked.activity.currentToolTitle
          ) {
            this.activityTracker.setStageActivity(
              ctx.ticket.id,
              "tool_running",
              `${stagePrefix} (${modelTag}): ${tracked.activity.currentToolTitle}`,
            );
          } else if (
            tracked.activity.phase === "thinking" ||
            tracked.activity.phase === "responding"
          ) {
            this.activityTracker.setStageActivity(
              ctx.ticket.id,
              "tool_running",
              `${stagePrefix} (${modelTag}): 正在分析冲突并验证修复（第 ${ctx.attempt} 轮）`,
            );
          }
          const now = Date.now();
          if (tracked.changed || now - lastIntegBroadcastAt >= 400) {
            lastIntegBroadcastAt = now;
            this.deps.onBroadcastDispatchUpdated?.(projectId);
          }
        },
      });
      if (this.closed) {
        throw new EffectShutdownAbortError("Server shutting down");
      }
      if (!integratorSessionId) {
        integratorSessionId = handle.sessionId;
      }
      this.recoveryTracker.clear(integRecoveryKey);

      const resolvedBeforeEnd = this.pendingIntegrators.has(ctx.ticket.id);
      if (resolvedBeforeEnd) {
        this.pendingIntegrators.delete(ctx.ticket.id);
        return {
          resolved: false,
          exitedWithoutToolCall: true,
          summary: "Integrator exited without calling resolution tool",
          modelInfo,
        };
      }
      const res = await completion;
      return { ...res, modelInfo: res.modelInfo ?? modelInfo };
    } catch (err) {
      this.pendingIntegrators.delete(ctx.ticket.id);
      if (err instanceof EffectShutdownAbortError || this.closed) {
        throw err instanceof EffectShutdownAbortError
          ? err
          : new EffectShutdownAbortError("Server shutting down");
      }
      const msg = err instanceof Error ? err.message : String(err);
      const integPoolId = this.extractPoolIdForTarget(
        resolvedTarget.providerId,
        resolvedTarget.modelId,
        msg,
      );
      const decision = await evaluateRecoveryDecision({
        key: integRecoveryKey,
        rateLimitKey: this.quotaCooldowns.buildPoolKey(
          resolvedTarget.providerId,
          integPoolId,
        ),
        errorMessage: msg,
        tracker: this.recoveryTracker,
        connectivityProbe: this.connectivityProbe,
        maxAutoHealRounds: 0,
        treatRepeatedRateLimitAsCooldown:
          settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
        networkBackoffBaseMs: this.deps.networkBackoffBaseMs,
        networkBackoffMaxMs: this.deps.networkBackoffMaxMs,
        maxNetworkWaitMs: this.deps.maxNetworkWaitMs,
        authReprobeDelaysMs: this.deps.authReprobeDelaysMs,
      });
      if (decision.action === "wait_network") {
        throw new EffectLaterError(decision.delayMs, decision.reason);
      }
      if (decision.action === "failover_quota") {
        this.quotaCooldowns.markPoolExhausted({
          providerId: resolvedTarget.providerId,
          poolId: integPoolId,
          lastError: msg,
          resetHint: decision.resetHint,
          cooldownMs: decision.suggestedCooldownMs,
          source: "runtime_error",
        });
        if (!quotaRetryUsed && settings.modelFallbackPolicy.enabled) {
          if (integratorSessionId) {
            await this.driver.stopSession(integratorSessionId).catch(() => undefined);
            integratorSessionId = null;
          }
          this.mcpGateway.revokeToken(integratorToken);
          return this.runIntegratorSession(projectId, ctx, true);
        }
      }
      return {
        resolved: false,
        conflictType: "technical_unresolved",
        summary: decision.userMessage,
        modelInfo,
      };
    } finally {
      if (integratorSessionId) {
        await this.driver.stopSession(integratorSessionId).catch(() => undefined);
      }
      this.mcpGateway.revokeToken(integratorToken);
    }
  }

  private resolveProjectRoot(projectId: string): string | null {
    const project = this.deps.projectService.getProjectById(projectId);
    const thread = this.deps.db
      .prepare("SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as { orca_repo_path: string | null } | undefined;
    return resolveProjectWorkspaceRoot(
      project,
      thread ? { orcaRepoPath: thread.orca_repo_path } : null,
    );
  }

  private ensureThreadRow(projectId: string): void {
    const existing = this.deps.db
      .prepare("SELECT project_id FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId);
    if (!existing) {
      const now = Date.now();
      this.deps.db
        .prepare(
          `INSERT INTO project_dispatch_threads (
             project_id, orca_environment, status, active_goal, latest_digest, created_at, updated_at
           ) VALUES (?, 'local', 'idle', '', '', ?, ?)`,
        )
        .run(projectId, now, now);
    }
  }

  private ensureProgressCapsule(
    projectId: string,
    tickets: SchedulingTicket[],
    options?: {
      originScope?: "project" | "studio_global";
      globalCapsuleMessageId?: string;
    },
  ): string {
    const settings = this.readSettingsSnapshot();
    const isGlobal = options?.originScope === "studio_global";
    const msgId = this.insertDispatchMessage(projectId, {
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: isGlobal
        ? `来自工作室通用调度：已派发 ${tickets.length} 项任务`
        : `已派发 ${tickets.length} 项任务`,
      status: "sent",
      payload: {
        ...(isGlobal ? { originScope: "studio_global" } : {}),
        ...(options?.globalCapsuleMessageId
          ? { globalCapsuleMessageId: options.globalCapsuleMessageId }
          : {}),
        dispatcherAgent: settings.dispatcherAgent,
        dispatcherModel: settings.dispatcherModel || null,
        jobs: tickets.map((t) => ({
          id: t.id,
          taskTitle: t.title,
          roleLabel: t.roleLabel,
          status: mapTicketStatusToJobStatus(t.status),
          ticketStatus: t.status,
          attemptNo: 1,
          agentId: t.providerId,
          modelId: t.modelId,
          worktreeMode: t.workspaceMode,
          dependsOnJobIds: t.dependsOn,
          dependencySpec: t.dependencySpec ?? null,
          dependencyBlocked: t.dependencyBlocked ?? null,
          dependencyProgress: this.engine.getTicketDependencyProgress(t.id),
          intentLane: t.intentLane ?? null,
          sprintContract: t.sprintContract ?? null,
        })),
      },
    });
    this.activeCapsuleByProject.set(projectId, msgId);
    this.deps.db
      .prepare(
        `UPDATE dispatch_execution_events
         SET capsule_message_id = ?
         WHERE project_id = ? AND capsule_message_id IS NULL
           AND kind IN ('user_request', 'coordinator_plan_start')`,
      )
      .run(msgId, projectId);
    return msgId;
  }

  private refreshCapsuleMessage(capsuleId: string, projectId: string): void {
    const row = this.deps.db
      .prepare("SELECT payload_json FROM dispatch_messages WHERE id = ? AND project_id = ?")
      .get(capsuleId, projectId) as { payload_json: string } | undefined;
    if (!row) return;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {}
    const tickets = this.engine
      .listTickets(projectId)
      .filter((t) => this.getTicketCapsuleId(t.id) === capsuleId);
    if (tickets.length === 0) return;
    payload.jobs = tickets.map((t) => {
      const asgs = this.engine.listAssignments(t.id);
      const latestAsg = asgs[asgs.length - 1];
      const recovery = this.recoveryTracker.get(t.id);
      return {
        id: t.id,
        taskTitle: t.title,
        roleLabel: t.roleLabel,
        status: mapTicketStatusToJobStatus(t.status),
        ticketStatus: t.status,
        attemptNo: asgs.length || 1,
        agentId: t.providerId,
        modelId: t.modelId,
        effectiveModelLabel: t.modelId || "默认模型",
        worktreeMode: t.worktreePath ? `path:${t.worktreePath}` : t.workspaceMode,
        dependsOnJobIds: t.dependsOn,
        dependencySpec: t.dependencySpec ?? null,
        dependencyBlocked: t.dependencyBlocked ?? null,
        dependencyProgress: this.engine.getTicketDependencyProgress(t.id),
        intentLane: t.intentLane ?? null,
        sprintContract: t.sprintContract ?? null,
        lastError: t.retainedReason ?? latestAsg?.lastError ?? null,
        recoveryState: recovery?.state ?? null,
        nextRetryAt: recovery?.nextRetryAt ?? null,
      };
    });
    const done = tickets.filter((t) => t.status === "merged").length;
    this.deps.db
      .prepare(
        "UPDATE dispatch_messages SET content_md = ?, payload_json = ? WHERE id = ?",
      )
      .run(`执行进度：${done}/${tickets.length} 已完成`, JSON.stringify(payload), capsuleId);
  }

  private insertDispatchMessage(
    projectId: string,
    msg: {
      role: "user" | "dispatcher" | "system";
      kind: "text" | "progress_capsule" | "decision_card" | "outcome_card" | "error";
      contentMd: string;
      status: "sent" | "pending_decision" | "resolved" | "superseded";
      payload: Record<string, unknown>;
    },
  ): string {
    const id = newId("msg");
    this.deps.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        msg.role,
        msg.kind,
        msg.contentMd,
        JSON.stringify(msg.payload),
        msg.status,
        Date.now(),
      );
    return id;
  }

  private syncTicketProjection(ticketId: string): void {
    const t = this.engine.getTicket(ticketId);
    if (!t) return;
    const asgs = this.engine.listAssignments(ticketId);
    const latestAsg = asgs[asgs.length - 1];
    const jobStatus = mapTicketStatusToJobStatus(t.status);
    const wtModeLabel = t.worktreePath
      ? `path:${t.worktreePath}`
      : t.workspaceMode;
    const capsuleId = this.getTicketCapsuleId(ticketId);

    this.deps.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, dispatch_message_id, orca_environment, orca_run_id, orca_dispatch_id,
           task_title, role_label, task_type, agent_id, model_id, model_tier, model_source,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status, last_error,
           result_summary, blocked_reason, base_git_ref, started_at, archived_at, archived_reason,
           owner_member_id, item_id,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, 'local', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           dispatch_message_id = COALESCE(orca_worker_jobs.dispatch_message_id, excluded.dispatch_message_id),
           orca_dispatch_id = excluded.orca_dispatch_id,
           task_type = excluded.task_type,
           agent_id = excluded.agent_id,
           model_id = excluded.model_id,
           model_tier = excluded.model_tier,
           model_source = excluded.model_source,
           worktree_mode = excluded.worktree_mode,
           attempt_no = excluded.attempt_no,
           status = excluded.status,
           last_error = excluded.last_error,
           result_summary = excluded.result_summary,
           blocked_reason = excluded.blocked_reason,
           started_at = COALESCE(orca_worker_jobs.started_at, excluded.started_at),
           archived_at = excluded.archived_at,
           archived_reason = excluded.archived_reason,
           owner_member_id = COALESCE(excluded.owner_member_id, orca_worker_jobs.owner_member_id),
           item_id = COALESCE(excluded.item_id, orca_worker_jobs.item_id),
           updated_at = excluded.updated_at,
           finished_at = excluded.finished_at`,
      )
      .run(
        t.id,
        t.projectId,
        capsuleId,
        latestAsg?.driverSessionId ?? null,
        t.title,
        t.roleLabel,
        t.taskType ?? "coding",
        t.providerId,
        t.modelId,
        t.modelTier ?? "t2",
        t.modelSource ?? "executor_default",
        wtModeLabel,
        t.mandate,
        JSON.stringify(t.dependsOn),
        latestAsg?.attemptNo ?? 1,
        jobStatus,
        t.retainedReason ?? latestAsg?.lastError ?? null,
        t.latestReport?.summary ?? null,
        t.humanAction ?? t.retainedReason ?? null,
        t.baseGitRef,
        latestAsg?.startedAt ?? null,
        t.archivedAt,
        t.archivedReason,
        t.ownerMemberId ?? null,
        t.itemId ?? null,
        t.createdAt,
        t.updatedAt,
        t.endedAt,
      );
  }

  private syncProjectThreadState(projectId: string): void {
    this.ensureThreadRow(projectId);
    const tickets = this.engine.listTickets(projectId);
    const activeInFlightPlanning =
      (this.activeCoordTurns.has(projectId) &&
        !this.coordTurnActedProjects.has(projectId)) ||
      this.activeExploreTurns.has(projectId);
    const hasPendingTurn = this.effects.hasReadyQueuedMatching(
      "route_turn",
      `${projectId}:`,
    );
    const hasPendingExploreTurn = this.effects.hasReadyQueuedMatching(
      "explore_turn",
      `${projectId}:`,
    );
    const isCoordRunning = activeInFlightPlanning || hasPendingTurn || hasPendingExploreTurn;

    let status: string = "idle";
    let digest = "";

    const hasPendingDecision = Boolean(
      this.deps.db
        .prepare(
          `SELECT 1 FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
           LIMIT 1`,
        )
        .get(projectId),
    );

    if (isCoordRunning) {
      status = "planning";
      digest =
        this.activeExploreTurns.has(projectId) || hasPendingExploreTurn
          ? "已接收消息，正在只读探索源码与共创方案…"
          : activeInFlightPlanning
            ? this.projectCoordLiveDigest.get(projectId) || "总控正在评估并调度工单"
            : "已接收新指令，正在排队接管处理…";
    } else if (
      hasPendingDecision ||
      tickets.some(
        (t) => t.status === "waiting_human" || t.status === "merge_blocked",
      )
    ) {
      status = "needs_you";
      digest = "有工单或合入需要你的确认";
    } else if (
      tickets.some((t) =>
        ["waiting_deps", "queued", "running", "ready_to_merge", "merging"].includes(
          t.status,
        ),
      )
    ) {
      status = "working";
      const waitingDepsCount = tickets.filter(
        (t) => t.status === "waiting_deps",
      ).length;
      const runningCount = tickets.filter((t) =>
        ["queued", "running", "ready_to_merge", "merging"].includes(t.status),
      ).length;
      digest =
        runningCount > 0
          ? `${runningCount} 个工单正在后台推进${waitingDepsCount > 0 ? `（${waitingDepsCount} 个等待前置）` : ""}`
          : `${waitingDepsCount} 个工单正在等待前置完成`;
    } else if (
      this.recoveryTracker.get(`coord:${projectId}`)?.state === "waiting_network"
    ) {
      status = "working";
      digest = "网络中断，总控等待恢复后自动继续调度";
    } else if (
      tickets.some((t) => t.status === "failed" || t.status === "blocked")
    ) {
      status = "error";
      digest = "部分工单受阻，已保留现场工作区";
    } else if (tickets.some((t) => t.status === "merged")) {
      status = "new_outcome";
      digest = "工单已完成并合入主干";
    }

    this.deps.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET status = ?, latest_digest = CASE WHEN ? <> '' THEN ? ELSE latest_digest END, updated_at = ?
         WHERE project_id = ?`,
      )
      .run(status, digest, digest, Date.now(), projectId);
  }

  private recordTicketCompletionAndMaybeSynthesizeOutcome(
    projectId: string,
    ticket: SchedulingTicket,
    opts: {
      title: string;
      detailMd: string;
      outcomeCardMd: string;
      payloadExtra?: Record<string, unknown>;
    },
  ): void {
    const capId = this.getTicketCapsuleId(ticket.id);
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: capId,
      jobId: ticket.id,
      kind: "worker_completed",
      fromNodeId: `worker:${ticket.id}`,
      toNodeId: "coordinator",
      actorRole: ticket.roleLabel,
      agentId: ticket.providerId,
      modelId: ticket.modelId,
      effectiveModelLabel: ticket.modelId || "默认模型",
      title: opts.title,
      detailMd: opts.detailMd,
      status: "done",
    });
    this.insertDispatchMessage(projectId, {
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: opts.outcomeCardMd,
      status: "sent",
      payload: {
        ticketId: ticket.id,
        ...(capId ? { capsuleMessageId: capId } : {}),
        ...(opts.payloadExtra ?? {}),
      },
    });
    const capsuleTickets = capId
      ? this.engine
          .listTickets(projectId)
          .filter((item) => this.getTicketCapsuleId(item.id) === capId)
      : [ticket];
    const allFinished = capsuleTickets.every(
      (item) =>
        item.status === "merged" ||
        item.status === "failed" ||
        item.status === "stopped",
    );
    if (allFinished) {
      const settings = this.readSettingsSnapshot();
      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: capId,
        jobId: null,
        kind: "outcome_synthesized",
        fromNodeId: "coordinator",
        toNodeId: "user",
        actorRole: "总控",
        agentId: settings.dispatcherAgent,
        modelId: settings.dispatcherModel || null,
        effectiveModelLabel: settings.dispatcherModel || "默认模型",
        title: "汇总本轮全部执行成果",
        detailMd: opts.detailMd,
        status: "done",
      });
    }
    this.wakeDependentTickets(ticket.id, projectId);
    this.effects.kick();
  }

  /** Single projection pipeline synchronizing DB job row, chat progress capsule, thread state, and WS push. */
  private projectTicketState(ticketId: string): void {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) return;
    this.syncTicketProjection(ticketId);
    reconcileStaleDecisionCards(this.deps.db, ticket.projectId);
    const capId = this.getTicketCapsuleId(ticketId);
    if (capId) {
      this.refreshCapsuleMessage(capId, ticket.projectId);
    }
    this.syncProjectThreadState(ticket.projectId);
    this.deps.onBroadcastDispatchUpdated?.(ticket.projectId);

    if (ticket.originScope === "studio_global" || ticket.globalCapsuleMessageId) {
      const projectNameById = this.buildProjectNameMap();
      if (ticket.globalCapsuleMessageId) {
        refreshGlobalCapsuleMessage(
          this.deps.db,
          this.engine,
          this.activityTracker,
          this.recoveryTracker,
          projectNameById,
          ticket.globalCapsuleMessageId,
        );
        maybeSynthesizeGlobalOutcomeCard(
          this.deps.db,
          this.engine,
          projectNameById,
          ticket.globalCapsuleMessageId,
        );
      }
      this.syncGlobalThreadState();
      this.deps.onBroadcastStudioDispatchUpdated?.([ticket.projectId]);
    }
  }

  private buildProjectNameMap(): Map<string, string> {
    return new Map(
      this.deps.projectService.listProjects().map((p) => [p.id, p.name]),
    );
  }

  syncGlobalThreadState(): void {
    const activeInFlightPlanning =
      this.isGlobalCoordTurnRunning && !this.globalCoordTurnActed;
    const hasPendingGlobalTurn =
      this.effects.hasReadyQueuedMatching("route_global_turn");
    const isGlobalCoordRunning =
      activeInFlightPlanning || hasPendingGlobalTurn;
    syncGlobalThreadState(this.deps.db, {
      isGlobalCoordRunning,
      liveDigest: activeInFlightPlanning
        ? this.globalCoordLiveDigest
        : hasPendingGlobalTurn
          ? "已接收跨项目调度指令，正在排队接管处理…"
          : null,
      waitingNetworkReason:
        this.recoveryTracker.get(`coord:${STUDIO_GLOBAL_COORD_KEY}`)?.state ===
        "waiting_network"
          ? "network"
          : null,
    });
  }

  private wakeDependentTickets(upstreamTicketId: string, projectId: string): void {
    this.engine.evaluateDependentsOfUpstream(upstreamTicketId, projectId);
  }

  private handleDependencyEvaluationActions(
    actions: DependencyEvalAction[],
  ): void {
    const affectedProjects = new Set<string>();
    const hasRelease = actions.some((a) => a.kind === "released_to_queued");

    for (const action of actions) {
      affectedProjects.add(action.projectId);
      const ticket = this.engine.getTicket(action.ticketId);
      const capId = this.getTicketCapsuleId(action.ticketId);

      if (action.kind === "released_to_queued") {
        supersedePendingDecisionCards(this.deps.db, action.projectId, {
          ticketId: action.ticketId,
          reason: "前置依赖已全部满足，工单已自动放行",
        });
        if (ticket) {
          recordExecutionEvent(this.deps.db, {
            projectId: action.projectId,
            capsuleMessageId: capId,
            jobId: action.ticketId,
            kind: "worker_queued",
            fromNodeId: "coordinator",
            toNodeId: `worker:${action.ticketId}`,
            actorRole: ticket.roleLabel,
            agentId: ticket.providerId,
            modelId: ticket.modelId,
            effectiveModelLabel: ticket.modelId || "默认模型",
            title: `前置已满足，释放启动：${ticket.title}`,
            detailMd: "全部前置依赖已就绪，已原子切换至 queued 并准备基于最新主干启动",
            status: "queued",
          });
        }
        this.projectTicketState(action.ticketId);
        continue;
      }

      if (action.kind === "cleared_block" || action.kind === "demoted_to_waiting_deps") {
        if (action.kind === "cleared_block") {
          supersedePendingDecisionCards(this.deps.db, action.projectId, {
            ticketId: action.ticketId,
            reason: "前置异常已恢复",
          });
        }
        this.projectTicketState(action.ticketId);
        continue;
      }

      if (action.kind === "drain_deferred") {
        if (ticket) {
          recordExecutionEvent(this.deps.db, {
            projectId: action.projectId,
            capsuleMessageId: capId,
            jobId: action.ticketId,
            kind: "worker_queued",
            fromNodeId: "coordinator",
            toNodeId: `worker:${action.ticketId}`,
            actorRole: ticket.roleLabel,
            agentId: ticket.providerId,
            modelId: ticket.modelId,
            effectiveModelLabel: ticket.modelId || "默认模型",
            title: `动态排空顺延（第 ${action.drainDeferCount} 次）：${ticket.title}`,
            detailMd: `检测到新增活跃写工单 ${action.addedUpstreamIds.join("、")}，已自动追加等待`,
            status: "waiting_deps",
          });
        }
        this.projectTicketState(action.ticketId);
        continue;
      }

      if (action.kind === "failed_fast") {
        supersedePendingDecisionCards(this.deps.db, action.projectId, {
          ticketId: action.ticketId,
          reason: "上游异常触发级联终止（fail_fast）",
        });
        this.recordTerminalFailureArtifacts(
          action.projectId,
          action.ticketId,
          ticket,
          "stopped",
          action.reason,
          "dependency_failed_fast",
        );
        this.projectTicketState(action.ticketId);
        continue;
      }

      if (action.kind === "needs_decision" && ticket) {
        this.ensureDependencyBlockedDecisionCard(
          action.projectId,
          ticket,
          action.abnormalUpstreams,
        );
        this.projectTicketState(action.ticketId);
      }
    }

    for (const pid of affectedProjects) {
      this.syncProjectThreadState(pid);
      this.deps.onBroadcastDispatchUpdated?.(pid);
    }
    if (hasRelease) {
      this.effects.kick();
    }
  }

  private ensureDependencyBlockedDecisionCard(
    projectId: string,
    ticket: SchedulingTicket,
    abnormalUpstreams: DependencyBlockedUpstream[],
  ): void {
    const signature = abnormalUpstreams
      .map((u) => `${u.ticketId}:${u.status}`)
      .sort()
      .join("|");
    const existingRows = this.deps.db
      .prepare(
        `SELECT id, payload_json FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .all(projectId) as Array<{ id: string; payload_json: string }>;
    for (const r of existingRows) {
      const p = parseJsonObjectSafe(r.payload_json);
      if (
        p.dependencyDecision === true &&
        p.ticketId === ticket.id &&
        p.abnormalSignature === signature
      ) {
        return;
      }
    }

    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId: ticket.id,
      reason: "前置异常状态已更新",
    });

    const summaryLines = abnormalUpstreams.map((u) => {
      const st =
        u.status === "deleted"
          ? "已删除"
          : u.status === "archived"
            ? "已归档"
            : u.status === "merge_blocked"
              ? "合入受阻"
              : u.status === "failed"
                ? "执行失败"
                : u.status === "stopped"
                  ? "已停止"
                  : u.status;
      return `- **${u.title}**（\`${u.ticketId}\`，状态：${st}${u.reason ? `，原因：${u.reason}` : ""}）`;
    });
    const question = [
      `工单「${ticket.title}」（\`${ticket.id}\`）正在等待的前置任务出现异常，请选择后续处理方式：`,
      "",
      ...summaryLines,
    ].join("\n");

    const options = [
      { id: "wait_fix", label: "等待该前置任务修复后再继续" },
      { id: "skip_and_proceed", label: "跳过该前置，立即放行当前任务" },
      { id: "cancel_ticket", label: "一并取消当前下游任务" },
    ];

    const msgId = this.insertDispatchMessage(projectId, {
      role: "dispatcher",
      kind: "decision_card",
      contentMd: question,
      status: "pending_decision",
      payload: {
        ticketId: ticket.id,
        workerJobId: ticket.id,
        dependencyDecision: true,
        abnormalSignature: signature,
        abnormalUpstreams,
        title: `前置依赖异常决策：${ticket.title}`,
        question,
        options,
      },
    });

    if (ticket.originScope === "studio_global") {
      const projName =
        this.deps.projectService.getProjectById(projectId)?.name ?? projectId;
      mirrorProjectDecisionCardToGlobal(this.deps.db, {
        projectId,
        projectName: projName,
        projectMessageId: msgId,
        ticketId: ticket.id,
        title: `前置依赖异常决策：${ticket.title}`,
        question,
        options,
        isDependencyDecision: true,
        abnormalUpstreams,
      });
    }
  }

  private recordTerminalFailureArtifacts(
    projectId: string,
    ticketId: string,
    ticket: SchedulingTicket | null,
    statusLabel: string,
    summary: string,
    category?: string,
  ): void {
    recordExecutionEvent(this.deps.db, {
      projectId,
      capsuleMessageId: this.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_failed",
      fromNodeId: `worker:${ticketId}`,
      toNodeId: "coordinator",
      actorRole: ticket?.roleLabel ?? "开发",
      agentId: ticket?.providerId ?? "antigravity",
      modelId: ticket?.modelId ?? null,
      effectiveModelLabel: ticket?.modelId || "默认模型",
      title: `工单受阻：${ticket?.title ?? ticketId}`,
      detailMd: summary.slice(0, 320),
      status: statusLabel,
    });
    this.insertDispatchMessage(projectId, {
      role: "system",
      kind: "error",
      contentMd: `工单 ${ticketId}（${ticket?.title ?? ticketId}）失败：${summary}`,
      status: "sent",
      payload: { ticketId, ...(category ? { category } : {}) },
    });
  }

  private isTicketImmuneToFailure(
    ticket: SchedulingTicket | null,
    assignmentId?: string | null,
  ): boolean {
    if (!ticket || ticket.endedAt != null) {
      return true;
    }
    if (
      ticket.status === "stopped" ||
      ticket.status === "merged" ||
      ticket.status === "ready_to_merge" ||
      ticket.status === "merging" ||
      ticket.status === "merge_blocked" ||
      ticket.status === "waiting_human"
    ) {
      return true;
    }
    if (assignmentId) {
      if (
        ticket.activeAssignmentId &&
        ticket.activeAssignmentId !== assignmentId
      ) {
        return true;
      }
      const asg = this.engine.getAssignment(assignmentId);
      if (asg && asg.status === "completed") {
        return true;
      }
    }
    return false;
  }

  private async handleWorkerFailure(
    ticketId: string,
    sessionId: string | null,
    workerToken: string,
    rawErr: unknown,
    settings: StudioSettingsSnapshot,
    assignmentId?: string | null,
  ): Promise<void> {
    this.activityTracker.clear(ticketId);
    this.clearWaitingHumanTimer(ticketId);
    if (sessionId) {
      this.activeSessionTokens.delete(sessionId);
      await this.driver.stopSession(sessionId).catch(() => undefined);
    }
    if (workerToken) {
      this.mcpGateway.revokeToken(workerToken);
    }
    this.slots.release(ticketId);

    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || this.isTicketImmuneToFailure(ticket, assignmentId)) {
      if (ticket) {
        const settleAs =
          ticket.status === "merged" ||
          ticket.status === "ready_to_merge" ||
          ticket.status === "merging"
            ? "completed"
            : "failed";
        this.workerStreams.flushActiveTurn(
          ticket.projectId,
          ticketId,
          assignmentId ?? ticket.activeAssignmentId ?? null,
          null,
          null,
          { settleRunningToolsAs: settleAs },
        );
      }
      this.recoveryTracker.clear(ticketId);
      return;
    }

    this.workerStreams.flushActiveTurn(
      ticket.projectId,
      ticketId,
      assignmentId ?? ticket.activeAssignmentId ?? null,
      null,
      null,
      { settleRunningToolsAs: "failed" },
    );

    const errorMessage =
      rawErr instanceof Error ? rawErr.message : String(rawErr);
    const workerPoolId = this.extractPoolIdForTarget(
      ticket.providerId,
      ticket.modelId,
      errorMessage,
    );
    const decision = await evaluateRecoveryDecision({
      key: ticketId,
      rateLimitKey: this.quotaCooldowns.buildPoolKey(ticket.providerId, workerPoolId),
      errorMessage,
      tracker: this.recoveryTracker,
      connectivityProbe: this.connectivityProbe,
      maxAutoHealRounds: settings.maxAutoHealRounds,
      treatRepeatedRateLimitAsCooldown:
        settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
      networkBackoffBaseMs: this.deps.networkBackoffBaseMs,
      networkBackoffMaxMs: this.deps.networkBackoffMaxMs,
      maxNetworkWaitMs: this.deps.maxNetworkWaitMs,
      authReprobeDelaysMs: this.deps.authReprobeDelaysMs,
      autoHealBackoffBaseMs: this.deps.autoHealBackoffBaseMs,
    });

    if (decision.action === "failover_quota") {
      this.recoveryTracker.clear(ticketId);
      const effectiveWorkerModel = await this.resolveEffectiveModelId(
        ticket.providerId,
        ticket.modelId,
      );
      const poolId = this.extractPoolIdForTarget(
        ticket.providerId,
        effectiveWorkerModel,
        errorMessage,
      );
      this.quotaCooldowns.markPoolExhausted({
        providerId: ticket.providerId,
        poolId,
        lastError: errorMessage,
        resetHint: decision.resetHint,
        cooldownMs: decision.suggestedCooldownMs,
        source: "runtime_error",
      });

      const { visitedPools, handoffCount } = this.collectTicketVisitedPools(ticketId);
      visitedPools.add(this.quotaCooldowns.buildPoolKey(ticket.providerId, poolId));
      const hasTicketImages =
        this.attachments.listPromptImagesForTriggers(
          ticket.projectId,
          this.collectTicketTriggerIds(ticket),
        ).length > 0;
      const fo = await this.resolveFailoverForTarget({
        currentProviderId: ticket.providerId,
        currentModelId: effectiveWorkerModel,
        currentEffort: ticket.modelEffort ?? null,
        activity: ticket.activityId,
        difficulty: ticket.taskDifficulty,
        requiredCapabilities: ticket.requiredCapabilities,
        hasImages: hasTicketImages,
        taskType: ticket.taskType ?? "coding",
        ticketModelTier: ticket.modelTier,
        settings,
        visitedPools,
        handoffCount,
      });

      if (fo.switched) {
        const isCrossCli = fo.providerId !== ticket.providerId;
        const inter = this.recordAndAnnounceWorkerHandoff({
          ticket,
          fromAssignmentId: assignmentId ?? ticket.activeAssignmentId ?? null,
          fromProviderId: ticket.providerId,
          fromModelId: ticket.modelId,
          toProviderId: fo.providerId,
          toModelId: fo.modelId,
          toTier: fo.modelTier,
          reason: `quota_exhausted:${decision.resetHint ?? "limit"}`,
          detailText: `${isCrossCli ? "跨 CLI 同源上下文接力" : "同 CLI 备选池切换"}：${ticket.providerId}${ticket.modelId ? ` / ${ticket.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
          dispatchDecision: fo.dispatchDecision ?? null,
        });
        this.engine.failoverTicket(ticketId, {
          providerId: fo.providerId,
          modelId: fo.modelId,
          modelEffort: fo.modelEffort ?? null,
          modelTier: fo.modelTier,
          dispatchDecision: fo.dispatchDecision ?? null,
          reason: decision.userMessage,
          isCrossCliHandoff: isCrossCli,
          handoffInteractionId: inter.id,
        });
        this.projectTicketState(ticketId);
        return;
      }

      if (fo.dispatchDecision) {
        this.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
      }

      const latestAfter = this.engine.getTicket(ticketId);
      if (this.isTicketImmuneToFailure(latestAfter, assignmentId) || !latestAfter) {
        return;
      }
      this.engine.workerReport(ticketId, {
        state: "failed",
        summary: fo.userMessage,
      });
      this.recordTerminalFailureArtifacts(
        latestAfter.projectId,
        ticketId,
        latestAfter,
        "failed",
        fo.userMessage,
        "quota_exhausted",
      );
      this.projectTicketState(ticketId);
      return;
    }

    if (decision.action === "wait_network") {
      this.engine.markTicketWaitingRecovery(
        ticketId,
        `waiting_network:${decision.userMessage}`,
      );
      this.projectTicketState(ticketId);
      throw new EffectLaterError(decision.delayMs, decision.reason);
    }

    if (decision.action === "retry_auto_heal") {
      const updated = this.engine.retryTicket(ticketId, {
        delayMs: decision.delayMs,
      });
      recordExecutionEvent(this.deps.db, {
        projectId: updated.projectId,
        capsuleMessageId: this.getTicketCapsuleId(ticketId),
        jobId: ticketId,
        kind: "worker_retry",
        fromNodeId: "coordinator",
        toNodeId: `worker:${ticketId}`,
        actorRole: updated.roleLabel,
        agentId: updated.providerId,
        modelId: updated.modelId,
        effectiveModelLabel: updated.modelId || "默认模型",
        title: `自动自愈重排：${updated.title}`,
        detailMd: decision.userMessage.slice(0, 320),
        status: "queued",
      });
      this.projectTicketState(ticketId);
      return;
    }

    this.recoveryTracker.clear(ticketId);
    const latest = this.engine.getTicket(ticketId);
    if (this.isTicketImmuneToFailure(latest, assignmentId) || !latest) {
      return;
    }
    this.engine.workerReport(ticketId, {
      state: "failed",
      summary: decision.userMessage,
    });
    this.recordTerminalFailureArtifacts(
      latest.projectId,
      ticketId,
      latest,
      "failed",
      decision.userMessage,
      decision.category,
    );
    this.projectTicketState(ticketId);
  }

  private getTicketCapsuleId(ticketId: string): string | null {
    const cached = this.ticketCapsuleMap.get(ticketId);
    if (cached) return cached;
    const persisted = this.engine.getTicket(ticketId)?.capsuleMessageId ?? null;
    if (persisted) {
      this.ticketCapsuleMap.set(ticketId, persisted);
    }
    return persisted;
  }

  private clearWaitingHumanTimer(ticketId: string): void {
    const timer = this.waitingHumanTimers.get(ticketId);
    if (timer) {
      clearTimeout(timer);
      this.waitingHumanTimers.delete(ticketId);
    }
  }

  private scheduleWaitingHumanHibernation(ticketId: string): void {
    this.clearWaitingHumanTimer(ticketId);
    const timer = setTimeout(() => {
      this.waitingHumanTimers.delete(ticketId);
      void this.hibernateWaitingWorker(ticketId);
    }, this.waitingHumanHibernateMs);
    timer.unref?.();
    this.waitingHumanTimers.set(ticketId, timer);
  }

  async hibernateWaitingWorker(ticketId: string): Promise<boolean> {
    this.clearWaitingHumanTimer(ticketId);
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket || ticket.status !== "waiting_human") {
      return false;
    }
    const { sessionId } = this.engine.hibernateWaitingTicket(ticketId);
    if (sessionId) {
      this.activeSessionTokens.delete(sessionId);
      await this.driver.stopSession(sessionId).catch(() => undefined);
    }
    this.slots.release(ticketId);
    this.concurrentReadOnlyTickets.delete(ticketId);
    this.releaseSerialSharedLease(ticket.projectId, ticketId);
    this.projectTicketState(ticketId);
    return true;
  }

  private releaseSerialSharedLease(projectId: string, ticketId: string): void {
    if (this.serialSharedLeases.get(projectId) !== ticketId) {
      return;
    }
    this.serialSharedLeases.delete(projectId);
    this.effects.rescheduleMatchingDueNow(
      "launch_assignment",
      (p, meta) =>
        p.projectId === projectId &&
        Boolean(meta.lastError?.startsWith("serial_shared")),
    );
    this.effects.rescheduleMatchingDueNow(
      "merge_ticket",
      (p, meta) =>
        p.projectId === projectId &&
        Boolean(meta.lastError?.startsWith("Waiting for active serial_shared")),
    );
    this.effects.kick();
  }

  getWorkerLiveLogs(ticketId: string): WorkerLiveLogEntry[] {
    return [...(this.workerLiveLogs.get(ticketId) ?? [])];
  }

  private appendWorkerLiveLog(ticketId: string, entry: WorkerLiveLogEntry): void {
    const existing = this.workerLiveLogs.get(ticketId) ?? [];
    existing.push(entry);
    if (existing.length > 120) {
      existing.splice(0, existing.length - 120);
    }
    this.workerLiveLogs.set(ticketId, existing);
  }

  async checkpointDirtyWorkspace(projectId: string, message?: string) {
    if (this.serialSharedLeases.has(projectId)) {
      throw new ServiceError(
        "当前项目存在运行中的 serial_shared 工单，禁止在执行期间创建主工作区 Checkpoint 提交",
        409,
        "SERIAL_SHARED_ACTIVE",
      );
    }
    const projectRoot = this.resolveProjectRoot(projectId);
    if (!projectRoot) {
      throw new ServiceError(
        "项目尚未绑定本地仓库路径，无法创建 Checkpoint 提交",
        400,
        "PROJECT_ROOT_MISSING",
      );
    }
    const checkpoint = await this.worktrees.createCheckpointCommit(
      projectRoot,
      message,
    );
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    return checkpoint;
  }

  private emitSerialMergeDecisionCard(
    projectId: string,
    ticket: SchedulingTicket,
    question: string,
  ): void {
    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId: ticket.id,
      reason: "串行工单合入状态已更新",
    });
    const mergeDecisionMsgId = this.insertDispatchMessage(projectId, {
      role: "dispatcher",
      kind: "decision_card",
      contentMd: question,
      status: "pending_decision",
      payload: {
        ticketId: ticket.id,
        workerJobId: ticket.id,
        mergeQueueDecision: true,
        conflictingFiles: [],
        worktreePath: null,
        title: `合并审批：${ticket.title}`,
        question,
        options: [
          { id: "approve_merge", label: "★ 推荐默认：确认合入主干并生效" },
          { id: "discard_merge", label: "废弃该工单变更并停止" },
        ],
      },
    });
    if (ticket.originScope === "studio_global") {
      const projName =
        this.deps.projectService.getProjectById(projectId)?.name ?? projectId;
      mirrorProjectDecisionCardToGlobal(this.deps.db, {
        projectId,
        projectName: projName,
        projectMessageId: mergeDecisionMsgId,
        ticketId: ticket.id,
        title: `合并审批：${ticket.title}`,
        question,
        options: [
          { id: "approve_merge", label: "★ 推荐默认：确认合入主干并生效" },
          { id: "discard_merge", label: "废弃该工单变更并停止" },
        ],
        isMergeDecision: true,
        conflictingFiles: [],
        worktreePath: null,
      });
    }
  }

  private completeSerialSharedMerge(
    projectId: string,
    ticket: SchedulingTicket,
  ): void {
    const merged = this.engine.markSerialTicketMerged(ticket.id);
    this.clearWaitingHumanTimer(ticket.id);
    this.activityTracker.clear(ticket.id);
    this.recoveryTracker.clear(ticket.id);
    supersedePendingDecisionCards(this.deps.db, projectId, {
      ticketId: ticket.id,
      reason: "工单已确认合入完成",
    });
    this.finalizeSerialMergedTicket(
      projectId,
      merged,
      merged.latestReport?.summary ?? "已完成串行合入确认",
    );
    this.projectTicketState(ticket.id);
    this.effects.kick();
  }

  private evaluateAndEnqueueMergedHooks(
    projectId: string,
    ticket: SchedulingTicket,
    mergedCommitSha: string | null,
  ): void {
    if (this.hooksEvaluatedTicketIds.has(ticket.id)) {
      return;
    }
    if ((ticket.hookDepth ?? 0) >= MAX_HOOK_CHAIN_DEPTH) {
      return;
    }
    const projectRoot = this.resolveProjectRoot(projectId);
    if (!projectRoot) return;
    const changedCount = countChangedFilesForTicketMerge(
      projectRoot,
      ticket.baseGitRef,
      mergedCommitSha,
    );
    const matchedRules = this.harness.evaluateTicketMergedHooks(
      projectRoot,
      ticket,
      changedCount,
    );
    this.hooksEvaluatedTicketIds.add(ticket.id);
    if (matchedRules.length === 0) return;

    const existingTickets = this.engine.listTickets(projectId);
    for (const rule of matchedRules) {
      if (rule.action.type !== "enqueue_ticket") continue;
      const alreadyCreated = existingTickets.some(
        (t) =>
          t.originMessageId === `hook:${rule.id}:${ticket.id}` ||
          (t.title === rule.action.title && t.dependsOn.includes(ticket.id)),
      );
      if (alreadyCreated) continue;

      const hookTicket = this.engine.createHookFollowupTicket(projectId, ticket, rule);
      const capId =
        this.getTicketCapsuleId(ticket.id) ??
        this.activeCapsuleByProject.get(projectId) ??
        this.ensureProgressCapsule(projectId, [hookTicket]);
      this.ticketCapsuleMap.set(hookTicket.id, capId);
      this.engine.setTicketCapsuleId(hookTicket.id, capId);
      recordExecutionEvent(this.deps.db, {
        projectId,
        capsuleMessageId: capId,
        jobId: hookTicket.id,
        kind: "worker_queued",
        fromNodeId: `worker:${ticket.id}`,
        toNodeId: `worker:${hookTicket.id}`,
        actorRole: hookTicket.roleLabel,
        agentId: hookTicket.providerId,
        modelId: hookTicket.modelId,
        effectiveModelLabel: hookTicket.modelId || "默认模型",
        modelTier: hookTicket.modelTier ?? "t2",
        title: `钩子自动派单：${hookTicket.title}`,
        detailMd: `由项目钩子 ${rule.name}（hookDepth=${hookTicket.hookDepth ?? 1}）确定性触发`,
        status: "queued",
      });
      this.projectTicketState(hookTicket.id);
    }
    this.effects.kick();
  }

  private queryExpandedTicketsForPlans(
    planIds: ReadonlyArray<string>,
  ): Record<
    string,
    Array<{
      id: string;
      title: string;
      roleLabel: string;
      status: string;
      updatedAt: number;
    }>
  > {
    const out: Record<
      string,
      Array<{
        id: string;
        title: string;
        roleLabel: string;
        status: string;
        updatedAt: number;
      }>
    > = {};
    const unique = Array.from(new Set(planIds.filter(Boolean)));
    if (unique.length === 0) return out;
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.deps.db
      .prepare(
        `SELECT id, explore_plan_id, title, role_label, status, updated_at
         FROM scheduling_tickets
         WHERE explore_plan_id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(...unique) as Array<{
      id: string;
      explore_plan_id: string;
      title: string;
      role_label: string;
      status: string;
      updated_at: number;
    }>;
    for (const r of rows) {
      const list = out[r.explore_plan_id] ?? [];
      list.push({
        id: r.id,
        title: r.title,
        roleLabel: r.role_label,
        status: r.status,
        updatedAt: r.updated_at,
      });
      out[r.explore_plan_id] = list;
    }
    return out;
  }

  private hydrateLiveRevising(projectId: string, plan: ExplorePlan): ExplorePlan {
    const liveRevising =
      !isExplorePlanConverted(plan) &&
      (this.activeExplorePlanIdsByProject.get(projectId) === plan.id ||
        (this.activeExploreTurns.has(projectId) &&
          this.harness.getActivePlanForProject(projectId)?.id === plan.id));
    if (liveRevising === plan.revising) return plan;
    return { ...plan, revising: liveRevising };
  }

  getHarnessState(projectId: string) {
    this.deps.projectService.requireProjectById(projectId);
    const projectRoot = this.resolveProjectRoot(projectId);
    const rawActive = this.harness.getActivePlanForProject(projectId);
    const rawPlans = this.harness.listPlansForProject(projectId);
    const plans = rawPlans.map((p) => this.hydrateLiveRevising(projectId, p));
    const activePlan = rawActive
      ? this.hydrateLiveRevising(projectId, rawActive)
      : null;
    const expandedTicketsByPlanId = this.queryExpandedTicketsForPlans(
      plans.map((p) => p.id),
    );
    return {
      activePlan,
      plans,
      expandedTicketsByPlanId,
      hooks: this.harness.readProjectHooks(projectRoot),
      projectTasteProfile: this.harness.getTasteProfile("project", projectRoot),
      studioTasteProfile: this.harness.getTasteProfile("studio", null),
    };
  }

  getExplorePlanDetail(projectId: string, planId: string) {
    this.deps.projectService.requireProjectById(projectId);
    const existing = this.harness.getPlan(planId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const plan = this.hydrateLiveRevising(projectId, existing);
    const ticketMap = this.queryExpandedTicketsForPlans([plan.id]);
    return {
      plan,
      expandedTickets: ticketMap[plan.id] ?? [],
    };
  }

  reviseExplorePlan(
    projectId: string,
    planId: string,
    input: {
      annotationIds?: string[];
      questionAnswers?: Array<{ questionId: string; answer: string }>;
      producerNote?: string;
    },
  ): { plan: ExplorePlan; submittedAnnotationCount: number; queued: true } {
    this.deps.projectService.requireProjectById(projectId);
    let plan = this.harness.assertPlanNotExpanded(planId);
    if (plan.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    if (this.activeExploreTurns.has(projectId)) {
      throw new ServiceError(
        "当前创意报告正在修订中，请等待本轮完成后再提交新批注",
        409,
        "PLAN_REVISION_IN_PROGRESS",
      );
    }

    const answerList = (input.questionAnswers ?? []).filter(
      (qa) => qa.questionId.trim() && qa.answer.trim(),
    );
    const resolvedAnswers: Array<{
      questionId: string;
      question: string;
      answer: string;
    }> = [];
    if (answerList.length > 0) {
      const answerMap = new Map(answerList.map((a) => [a.questionId, a.answer.trim()]));
      const nextQuestions = plan.openQuestions.map((q) => {
        const picked = answerMap.get(q.id);
        if (!picked) return q;
        resolvedAnswers.push({ questionId: q.id, question: q.question, answer: picked });
        return { ...q, selectedOption: picked, resolved: true };
      });
      plan = this.harness.updatePlanByUser(planId, {
        openQuestions: nextQuestions,
      });
    }

    const listed = this.reportAnnotations.listAnnotations(projectId, {
      targetKind: "explore_plan",
      targetKey: planId,
      status: "open",
    });
    const wantedIds =
      input.annotationIds && input.annotationIds.length > 0
        ? new Set(input.annotationIds)
        : null;
    const selectedAnnotations = wantedIds
      ? listed.annotations.filter((a) => wantedIds.has(a.id))
      : listed.annotations;

    const cleanNote = (input.producerNote ?? "").trim();
    if (
      selectedAnnotations.length === 0 &&
      resolvedAnswers.length === 0 &&
      !cleanNote
    ) {
      throw new ServiceError(
        "请至少添加一条划词批注、选择待确认问题或填写补充说明后再提交修订",
        400,
        "VALIDATION_ERROR",
      );
    }

    const compiledPrompt = compileExplorePlanRevisionPrompt({
      planTitle: plan.title,
      currentRevision: plan.revision,
      annotations: selectedAnnotations.map((a) => ({
        id: a.id,
        kind: a.kind,
        commentMd: a.commentMd,
        anchor: a.anchor,
      })),
      questionAnswers: resolvedAnswers,
      producerNote: cleanNote || undefined,
    });

    const revisingPlan = this.harness.createOrUpdatePlan({
      id: plan.id,
      projectId,
      title: plan.title,
      revising: true,
    });
    this.activeExplorePlanIdsByProject.set(projectId, revisingPlan.id);
    this.upsertCreativeReportAnchorMessage(projectId, revisingPlan, {
      revising: true,
    });

    const revTriggerId = `rev-${crypto.randomUUID().slice(0, 8)}`;
    this.effects.enqueue("explore_turn", `${projectId}:explore_rev:${revTriggerId}`, {
      projectId,
      triggerId: revTriggerId,
      text: compiledPrompt,
      lane: revisingPlan.lane,
      planId: revisingPlan.id,
      isRevision: true,
      submittedAnnotationIds: selectedAnnotations.map((a) => a.id),
      producerNote: cleanNote,
      questionAnswers: resolvedAnswers,
    });
    this.syncProjectThreadState(projectId);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    this.effects.kick();

    return {
      plan: revisingPlan,
      submittedAnnotationCount: selectedAnnotations.length,
      queued: true,
    };
  }

  saveExplorePlan(
    projectId: string,
    planId: string,
    options?: { promoteToWiki?: boolean },
  ): { plan: ExplorePlan; artifactPath: string | null } {
    this.deps.projectService.requireProjectById(projectId);
    const existing = this.harness.getPlan(planId);
    if (!existing || existing.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const projectRoot = this.resolveProjectRoot(projectId);
    const artifactPath = this.harness.savePlanArtifactToWorkspace(
      projectRoot,
      planId,
      options,
    );
    const nextPlan =
      !isExplorePlanConverted(existing) &&
      (existing.status === "exploring" || existing.status === "ready")
        ? this.harness.markPlanStatus(planId, "saved")
        : existing;
    this.upsertCreativeReportAnchorMessage(projectId, nextPlan);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    return { plan: nextPlan, artifactPath };
  }

  expandExplorePlan(
    projectId: string,
    planId: string,
    options?: { selectedTaskKeys?: string[] },
  ): { plan: ExplorePlan; tickets: SchedulingTicket[] } {
    this.deps.projectService.requireProjectById(projectId);
    if (this.expandingPlanIds.has(planId)) {
      throw new ServiceError(
        "该创意报告正在转换为执行工单，请勿重复点击",
        409,
        "PLAN_EXPAND_IN_PROGRESS",
      );
    }
    if (this.activeExplorePlanIdsByProject.get(projectId) === planId) {
      throw new ServiceError(
        "当前创意报告仍在修订中，请等待本轮更新完成后再定稿转工单",
        409,
        "PLAN_REVISION_IN_PROGRESS",
      );
    }
    this.expandingPlanIds.add(planId);
    try {
      let plan = this.harness.assertPlanNotExpanded(planId);
      if (plan.projectId !== projectId) {
        throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
      }
      if (options?.selectedTaskKeys) {
        const selectedSet = new Set(options.selectedTaskKeys);
        plan = this.harness.updatePlanByUser(planId, {
          tasks: plan.tasks.map((t) => ({ ...t, selected: selectedSet.has(t.key) })),
        });
      }
      const groups = groupTasksForExpansion(plan.tasks);
      if (groups.length === 0) {
        throw new ServiceError("当前方案中没有可展开的已选任务", 400, "NO_SELECTED_TASKS");
      }
      const projectRoot = this.resolveProjectRoot(projectId);
      this.harness.savePlanArtifactToWorkspace(projectRoot, planId);

      const tickets = this.engine.createExpandedPlanTickets(
        projectId,
        plan,
        groups,
        (group) =>
          buildDefaultSprintContract({
            contractId: `sc-${plan!.id}-${group.primary.key}`,
            lane: plan!.lane,
            verificationDomain:
              plan!.lane === "L3_visual_anchor" ? "subjective_visual" : "objective",
            title: group.primary.title,
            text: group.primary.goal,
            goals: [group.primary.goal, ...group.substeps.map((s) => s.goal)],
            nonGoals: plan!.nonGoals,
            defaultAssumptions: plan!.defaultAssumptions,
            targetFiles: Array.from(
              new Set([
                ...group.primary.targetFiles,
                ...group.substeps.flatMap((s) => s.targetFiles),
              ]),
            ),
            visualAnchorRefs: plan!.visualAnchorRefs,
            acceptanceCriteria:
              group.primary.acceptanceCriteria.length > 0
                ? group.primary.acceptanceCriteria
                : plan!.acceptanceCriteria,
            sourcePlanId: plan!.id,
          }),
      );

      const expandedPlan = this.harness.markPlanExpanded(
        planId,
        tickets.map((t) => t.id),
      );
      this.upsertCreativeReportAnchorMessage(projectId, expandedPlan, {
        revising: false,
      });
      const capsuleId = this.ensureProgressCapsule(projectId, tickets);
      for (const t of tickets) {
        this.ticketCapsuleMap.set(t.id, capsuleId);
        this.engine.setTicketCapsuleId(t.id, capsuleId);
        recordExecutionEvent(this.deps.db, {
          projectId,
          capsuleMessageId: capsuleId,
          jobId: t.id,
          kind: "worker_queued",
          fromNodeId: "coordinator",
          toNodeId: `worker:${t.id}`,
          actorRole: t.roleLabel,
          agentId: t.providerId,
          modelId: t.modelId,
          effectiveModelLabel: t.modelId || "默认模型",
          modelTier: t.modelTier ?? "t2",
          title: `展开方案工单：${t.title}`,
          detailMd: t.mandate.slice(0, 320),
          status: "queued",
        });
        this.syncTicketProjection(t.id);
      }
      this.refreshCapsuleMessage(capsuleId, projectId);
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      this.effects.kick();
      return { plan: expandedPlan, tickets };
    } finally {
      this.expandingPlanIds.delete(planId);
    }
  }

  skipExplorePlanToDispatch(
    projectId: string,
    planId: string,
  ): { plan: ExplorePlan; queued: true } {
    this.deps.projectService.requireProjectById(projectId);
    const plan = this.harness.assertPlanNotExpanded(planId);
    if (plan.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const updated = this.harness.markPlanStatus(planId, "saved");
    this.upsertCreativeReportAnchorMessage(projectId, updated, { revising: false });
    const triggerText = [
      `直接按方案诉求派单执行：${plan.title}`,
      plan.summary ? `背景摘要：${plan.summary}` : "",
      plan.nonGoals.length > 0 ? `保护边界：${plan.nonGoals.join("；")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    this.effects.enqueue("route_turn", `${projectId}:skip_explore:${planId}`, {
      projectId,
      triggerId: `skip-${planId}`,
      text: triggerText,
      isHandback: false,
    });
    this.syncProjectThreadState(projectId);
    this.deps.onBroadcastDispatchUpdated?.(projectId);
    this.effects.kick();
    return { plan: updated, queued: true };
  }

  /** Dispatches a direct CLI ticket linked to a Work Item (Phase 1A human/API delegation). */
  createDirectTicketForWorkItem(input: {
    projectId: string;
    itemId: string;
    title: string;
    mandate: string;
    roleLabel?: string;
    taskType?: string;
    providerId?: string;
    modelId?: string | null;
    ownerMemberId: string;
  }): { ticketId: string } {
    if (input.providerId?.trim() || input.modelId?.trim()) {
      this.assertSelectedModelOrThrow(input.providerId, input.modelId);
    }
    const validTaskType = SchedulingTaskTypeSchema.safeParse(input.taskType);
    const created = this.engine.createDirectTicketForItem({
      projectId: input.projectId,
      itemId: input.itemId,
      title: input.title,
      mandate: input.mandate,
      roleLabel: input.roleLabel,
      taskType: validTaskType.success ? validTaskType.data : undefined,
      providerId: input.providerId,
      modelId: input.modelId,
      ownerMemberId: input.ownerMemberId,
    });
    this.syncTicketProjection(created.ticketId);
    this.syncProjectThreadState(input.projectId);
    this.deps.onBroadcastDispatchUpdated?.(input.projectId);
    this.effects.kick();
    return created;
  }

  private finalizeSerialMergedTicket(
    projectId: string,
    ticket: SchedulingTicket,
    summary: string,
  ): void {
    this.recordTicketCompletionAndMaybeSynthesizeOutcome(projectId, ticket, {
      title: `串行工单完成：${ticket.title}`,
      detailMd: summary.slice(0, 320) || "已完成串行直出变更",
      outcomeCardMd: `串行工单「${ticket.title}」已执行完成：${summary.slice(0, 200)}`,
      payloadExtra: { workspaceMode: ticket.workspaceMode },
    });
    this.evaluateAndEnqueueMergedHooks(projectId, ticket, null);
  }
}
