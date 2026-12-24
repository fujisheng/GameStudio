import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";
import {
  ALL_GSORG_TOOL_NAMES,
  DEFAULT_OUTPUT_LANGUAGE,
  DISPATCH_ACTIVITY_IDS,
  DependencyBarrierModeSchema,
  DependencyBarrierScopeSchema,
  DependencyConditionSchema,
  DependencyFailurePolicySchema,
  DispatchActivityIdSchema,
  ExploreTodoTaskSchema,
  getAllowedGsorgToolNames,
  GlobalCoordCreateProjectArgsSchema,
  GlobalCoordGetTicketReportArgsSchema,
  GlobalCoordListCapabilitiesArgsSchema,
  GlobalCoordReadHistoryArgsSchema,
  GlobalCoordRequestStatusArgsSchema,
  GlobalCoordRetryTicketArgsSchema,
  GlobalCoordUpdateProjectStatusArgsSchema,
  GlobalRouteDecisionItemSchema,
  ModelCapabilityIdSchema,
  SCHEDULING_TASK_TYPES,
  SchedulingTaskTypeSchema,
  TASK_REPORT_TYPES,
  TaskDifficultySchema,
  TaskReportPayloadSchema,
  TicketDependencySpecSchema,
  auditCoordinatorBoundary,
  buildOutputLanguageReminder,
  formatCoordinatorBoundaryRejection,
  getTaskReportTypeSpec,
  parseTaskReportPayloadLenient,
  resolveTaskReportType,
  type BlindReviewResult,
  type DispatchActivityId,
  ExploreOpenQuestionSchema,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ExploreTodoTask,
  type GlobalCoordCreateProjectArgs,
  type GlobalCoordGetTicketReportArgs,
  type GlobalCoordListCapabilitiesArgs,
  type GlobalCoordReadHistoryArgs,
  type GlobalCoordRequestStatusArgs,
  type GlobalCoordRetryTicketArgs,
  type GlobalCoordUpdateProjectStatusArgs,
  type GlobalRouteDecisionItem,
  type ModelCapabilityId,
  type OutputLanguage,
  type ProducerUtterance,
  type SchedulingTaskType,
  type TaskDifficulty,
  type TaskReportPayload,
} from "@gamestudio/protocol";
import type { SchedulingEngine } from "./scheduling-engine.js";
import type { MergeQueueService } from "./merge-queue-service.js";
import type { GlobalRouteDecisionResult, RouteDecisionItem } from "./types.js";
import type { SessionRole } from "./runtime-driver.js";
import { ServiceError } from "../services/json-helpers.js";
import type {
  StudioPluginAgentCallerContext,
  StudioPluginMcpCallerContext,
} from "../plugins/types.js";
import type { WorkerStreamStore } from "./worker-stream-store.js";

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
  triggerThreadId?: string | null;
  triggerMessageId?: string | null;
  triggerIsPrivateDm?: boolean;
  hopCount?: number;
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
  }) => Promise<{ asked: boolean; detail: string }> | { asked: boolean; detail: string };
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
  ) => Promise<{ asked: boolean; detail: string }> | { asked: boolean; detail: string };
  onWorkerReport?: (input: {
    projectId: string;
    ticketId: string;
    state: string;
    summary: string;
    humanAction?: string | null;
    taskReport?: TaskReportPayload;
  }) => void;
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
  }) => void;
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

const CoordRouteItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("accept"),
    triggerId: z.string().min(1),
    title: z.string().min(1).max(200),
    mandate: z.string().min(1),
    roleLabel: z.string().optional(),
    taskType: SchedulingTaskTypeSchema.optional(),
    activity: DispatchActivityIdSchema.optional(),
    difficulty: TaskDifficultySchema.optional(),
    requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
    requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
    workspaceMode: z.enum(["isolated_worktree", "serial_shared"]).optional(),
    localKey: z.string().trim().min(1).max(80).optional(),
    dependsOn: z.array(z.string()).optional(),
    dependsOnKeys: z.array(z.string()).optional(),
    dependencySpec: TicketDependencySpecSchema.partial().optional(),
    providerId: z.string().optional(),
    modelId: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal("update_deps"),
    triggerId: z.string().min(1),
    ticketId: z.string().min(1),
    addDependsOn: z.array(z.string()).optional(),
    removeDependsOn: z.array(z.string()).optional(),
    detachBarrier: z.boolean().optional(),
    barrier: DependencyBarrierModeSchema.optional(),
    barrierScope: DependencyBarrierScopeSchema.optional(),
    condition: DependencyConditionSchema.optional(),
    onFailure: DependencyFailurePolicySchema.optional(),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal("attach"),
    triggerId: z.string().min(1),
    ticketId: z.string().min(1),
    note: z.string().min(1),
  }),
  z.object({
    kind: z.literal("stop"),
    triggerId: z.string().min(1),
    ticketId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal("ignore"),
    triggerId: z.string().min(1),
    reason: z.string().min(1),
  }),
]);

const CoordRouteArgsSchema = z.object({
  decisions: z.array(CoordRouteItemSchema).min(1).max(20),
  replyText: z.string().max(4000).optional(),
});

const CoordNoteArgsSchema = z.object({
  ticketId: z.string().min(1),
  text: z.string().min(1),
});

const CoordAskUserArgsSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).max(8).optional(),
});

const CoordRequestStatusArgsSchema = z.object({
  ticketId: z.string().min(1),
});

const CoordReplyArgsSchema = z.object({
  text: z.string().min(1),
});

const GlobalCoordListTicketsArgsSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  status: z.string().trim().min(1).optional(),
});

const GlobalCoordGetProjectDigestArgsSchema = z.object({
  projectId: z.string().trim().min(1),
});

const GlobalCoordRouteArgsSchema = z.object({
  decisions: z.array(GlobalRouteDecisionItemSchema).min(1).max(20),
  replyText: z.string().max(4000).optional(),
});

const GlobalCoordNoteArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  ticketId: z.string().trim().min(1),
  text: z.string().min(1),
});

const GlobalCoordAskUserArgsSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).max(12).optional(),
  kind: z.enum(["project_disambiguation", "clarification"]).optional(),
});

const GlobalCoordReplyArgsSchema = z.object({
  text: z.string().min(1),
});

const WorkerReportArgsSchema = z.object({
  state: z.enum(["progress", "ready", "blocked", "failed", "dropped"]),
  summary: z.string().min(1),
  humanAction: z.string().nullable().optional(),
  deliverables: z.array(z.string()).optional(),
  taskReport: TaskReportPayloadSchema.optional(),
});

const WorkerHandbackArgsSchema = z.object({
  triggerId: z.string().min(1),
  reason: z.string().min(1).max(500),
});

const WorkerRequestMergeArgsSchema = z.object({
  summary: z.string().min(1),
  verificationEvidence: z.string().optional(),
  taskReport: TaskReportPayloadSchema.optional(),
});

function stripNullOptionalProps(
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    if (v !== null && v !== undefined) {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

function stripNullAndBlankOptionalProps(
  rawArgs: Record<string, unknown>,
  optionalStringKeys: readonly string[],
): Record<string, unknown> {
  const cleaned = stripNullOptionalProps(rawArgs);
  const blankable = new Set(optionalStringKeys);
  for (const key of blankable) {
    const val = cleaned[key];
    if (typeof val === "string" && val.trim() === "") {
      delete cleaned[key];
    }
  }
  return cleaned;
}

function normalizeGlobalCoordEngineType(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (
    trimmed === "unity" ||
    trimmed === "unreal" ||
    trimmed === "godot" ||
    trimmed === "web" ||
    trimmed === "custom"
  ) {
    return trimmed;
  }
  if (trimmed.includes("unity")) return "unity";
  if (trimmed.includes("unreal") || /\bue[45]?\b/.test(trimmed)) return "unreal";
  if (trimmed.includes("godot")) return "godot";
  if (
    trimmed.includes("web") ||
    trimmed.includes("html5") ||
    trimmed.includes("browser") ||
    /\bh5\b/.test(trimmed)
  ) {
    return "web";
  }
  if (
    trimmed.includes("custom") ||
    trimmed.includes("3d") ||
    trimmed.includes("2d")
  ) {
    return "custom";
  }
  return trimmed;
}

function normalizeGlobalCoordGenre(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (
    trimmed === "tower_defense" ||
    trimmed === "roguelike" ||
    trimmed === "card" ||
    trimmed === "puzzle" ||
    trimmed === "adventure" ||
    trimmed === "custom"
  ) {
    return trimmed;
  }
  if (trimmed.includes("塔防") || trimmed.includes("tower")) return "tower_defense";
  if (trimmed.includes("肉鸽") || trimmed.includes("rogue")) return "roguelike";
  if (trimmed.includes("卡牌") || trimmed.includes("card")) return "card";
  if (
    trimmed.includes("消除") ||
    trimmed.includes("解谜") ||
    trimmed.includes("jam") ||
    trimmed.includes("puzzle") ||
    trimmed.includes("match")
  ) {
    return "puzzle";
  }
  if (trimmed.includes("冒险") || trimmed.includes("adventure")) return "adventure";
  return "custom";
}

function normalizeGlobalCoordCreateProjectArgs(
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned = stripNullAndBlankOptionalProps(rawArgs, [
    "engineType",
    "genre",
    "artStyle",
    "localPath",
    "triggerId",
  ]);
  if (typeof cleaned.engineType === "string") {
    const normalized = normalizeGlobalCoordEngineType(cleaned.engineType);
    if (normalized) {
      cleaned.engineType = normalized;
    } else {
      delete cleaned.engineType;
    }
  }
  if (typeof cleaned.genre === "string") {
    const normalized = normalizeGlobalCoordGenre(cleaned.genre);
    if (normalized) {
      cleaned.genre = normalized;
    } else {
      delete cleaned.genre;
    }
  }
  return cleaned;
}

function normalizeCoordRouteArgs(
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned = stripNullAndBlankOptionalProps(rawArgs, ["replyText"]);
  if (Array.isArray(cleaned.decisions)) {
    cleaned.decisions = cleaned.decisions.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return item;
      }
      return stripNullAndBlankOptionalProps(item as Record<string, unknown>, [
        "ticketId",
        "title",
        "mandate",
        "roleLabel",
        "taskType",
        "activity",
        "difficulty",
        "workspaceMode",
        "localKey",
        "providerId",
        "modelId",
        "note",
        "reason",
      ]);
    });
  }
  return cleaned;
}

function normalizeGlobalCoordRouteArgs(
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned = stripNullAndBlankOptionalProps(rawArgs, ["replyText"]);
  if (Array.isArray(cleaned.decisions)) {
    cleaned.decisions = cleaned.decisions.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return item;
      }
      return stripNullAndBlankOptionalProps(item as Record<string, unknown>, [
        "projectId",
        "ticketId",
        "title",
        "mandate",
        "roleLabel",
        "taskType",
        "activity",
        "difficulty",
        "workspaceMode",
        "localKey",
        "providerId",
        "modelId",
        "note",
        "reason",
      ]);
    });
  }
  return cleaned;
}

const WORKER_REPORT_STATE_ALIASES: Record<
  string,
  "progress" | "ready" | "blocked" | "failed" | "dropped"
> = {
  progress: "progress",
  in_progress: "progress",
  "in-progress": "progress",
  running: "progress",
  working: "progress",
  updating: "progress",
  ongoing: "progress",
  ready: "ready",
  done: "ready",
  completed: "ready",
  complete: "ready",
  finished: "ready",
  success: "ready",
  succeeded: "ready",
  blocked: "blocked",
  waiting: "blocked",
  waiting_human: "blocked",
  "waiting-human": "blocked",
  needs_input: "blocked",
  need_human: "blocked",
  paused: "blocked",
  failed: "failed",
  fail: "failed",
  failure: "failed",
  error: "failed",
  dropped: "dropped",
  cancelled: "dropped",
  canceled: "dropped",
  aborted: "dropped",
  skip: "dropped",
  skipped: "dropped",
};

function normalizeHumanActionArg(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === false) {
    return null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    for (const key of ["question", "text", "message", "prompt", "summary", "title"]) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
    }
    return null;
  }
  return null;
}

function normalizeDeliverablesArg(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? [trimmed] : undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  const items: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const t = item.trim();
      if (t) items.push(t);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      for (const k of ["path", "file", "name", "url", "title"]) {
        const val = rec[k];
        if (typeof val === "string" && val.trim()) {
          items.push(val.trim());
          break;
        }
      }
    }
  }
  return items.length > 0 ? items : undefined;
}

function normalizeOptionalTaskReportArg(raw: unknown): TaskReportPayload | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string" && !raw.trim()) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 0) {
    return undefined;
  }
  return parseTaskReportPayloadLenient(raw);
}

function extractFallbackSummary(
  rawArgs: Record<string, unknown>,
  taskReport?: TaskReportPayload,
  humanAction?: string | null,
): string {
  for (const key of ["summary", "message", "text", "content"]) {
    const val = rawArgs[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  if (taskReport?.executiveSummary?.trim()) {
    return taskReport.executiveSummary.trim();
  }
  if (humanAction?.trim()) {
    return humanAction.trim();
  }
  return "";
}

function parseWorkerReportArgs(rawArgs: Record<string, unknown>) {
  const humanAction = normalizeHumanActionArg(rawArgs.humanAction);
  const taskReport = normalizeOptionalTaskReportArg(rawArgs.taskReport);
  const deliverables = normalizeDeliverablesArg(rawArgs.deliverables);
  const summary = extractFallbackSummary(rawArgs, taskReport, humanAction);
  if (!summary) {
    throw new Error("worker_report requires a non-empty 'summary' describing progress or result");
  }

  let normalizedState: "progress" | "ready" | "blocked" | "failed" | "dropped";
  if (rawArgs.state === undefined || rawArgs.state === null || rawArgs.state === "") {
    normalizedState = humanAction ? "blocked" : "progress";
  } else {
    const rawStateStr = String(rawArgs.state).trim().toLowerCase();
    const mapped = WORKER_REPORT_STATE_ALIASES[rawStateStr];
    if (!mapped) {
      throw new Error(
        `Invalid worker_report state '${String(rawArgs.state)}'; expected progress | ready | blocked | failed | dropped`,
      );
    }
    normalizedState = mapped;
  }

  return WorkerReportArgsSchema.parse({
    state: normalizedState,
    summary,
    humanAction: humanAction ?? null,
    ...(deliverables ? { deliverables } : {}),
    ...(taskReport ? { taskReport } : {}),
  });
}

function parseWorkerRequestMergeArgs(rawArgs: Record<string, unknown>) {
  const taskReport = normalizeOptionalTaskReportArg(rawArgs.taskReport);
  let verificationEvidence: string | undefined;
  const rawVer = rawArgs.verificationEvidence;
  if (typeof rawVer === "string" && rawVer.trim()) {
    verificationEvidence = rawVer.trim();
  } else if (Array.isArray(rawVer)) {
    const joined = rawVer
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean)
      .join("\n");
    if (joined) verificationEvidence = joined;
  }
  const summary = extractFallbackSummary(rawArgs, taskReport, null);
  if (!summary) {
    throw new Error("worker_request_merge requires a non-empty 'summary'");
  }
  return WorkerRequestMergeArgsSchema.parse({
    summary,
    ...(verificationEvidence ? { verificationEvidence } : {}),
    ...(taskReport ? { taskReport } : {}),
  });
}

const WorkerReadContextArgsSchema = z.object({
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const WorkerReadSessionArgsSchema = z.object({
  afterSeq: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(60).optional(),
  scope: z.enum(["conversation", "tools", "all"]).optional(),
});

const WorkerSearchSessionArgsSchema = z.object({
  query: z.string().trim().min(1).max(200),
  scope: z.enum(["conversation", "tools", "all"]).optional(),
  limit: z.number().int().min(1).max(40).optional(),
});

const WorkerConsultPeerArgsSchema = z.object({
  question: z.string().trim().min(1).max(4000),
  targetProviderId: z.string().trim().max(120).optional(),
  targetModelId: z.string().trim().max(200).optional(),
  targetTaskType: SchedulingTaskTypeSchema.optional(),
  targetActivity: DispatchActivityIdSchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
  focusFiles: z.array(z.string().trim().min(1)).max(12).optional(),
  screenshotPaths: z.array(z.string().trim().min(1).max(400)).max(6).optional(),
  includeTicketImages: z.boolean().optional(),
});

const WorkerRequestReviewArgsSchema = z.object({
  summary: z.string().trim().max(2000).optional(),
  focusAreas: z.array(z.string().trim().min(1)).max(8).optional(),
  targetProviderId: z.string().trim().max(120).optional(),
  targetModelId: z.string().trim().max(200).optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
  visualReview: z.boolean().optional(),
  screenshotPaths: z.array(z.string().trim().min(1).max(400)).max(6).optional(),
});

const WorkerDelegateStageArgsSchema = z.object({
  handoffSummary: z.string().trim().min(1).max(4000),
  nextStageMandate: z.string().trim().min(1).max(4000),
  targetTaskType: SchedulingTaskTypeSchema.optional(),
  targetActivity: DispatchActivityIdSchema.optional(),
  difficulty: TaskDifficultySchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
  targetProviderId: z.string().trim().max(120).optional(),
  targetModelId: z.string().trim().max(200).optional(),
});

const FunctionalConflictPointArgsSchema = z.object({
  featureArea: z.string().trim().min(1).max(200),
  incomingBehavior: z.string().trim().min(1).max(800),
  mainlineBehavior: z.string().trim().min(1).max(800),
  tradeOff: z.string().trim().max(600).optional(),
});

const IntegratorResolvedArgsSchema = z.object({
  summary: z.string().min(1),
  conflictCategory: z.enum(["non_functional", "gate_failure"]).optional(),
});

const IntegratorEscalateArgsSchema = z.object({
  reason: z.string().min(1),
  conflictType: z
    .enum(["functional_conflict", "needs_escalation", "technical_unresolved"])
    .optional(),
  functionalConflictPoints: z.array(FunctionalConflictPointArgsSchema).max(12).optional(),
  attemptedSteps: z.string().trim().max(2000).optional(),
  recommendedAction: z.string().trim().max(1000).optional(),
});

const ExplorerUpdatePlanArgsSchema = z.object({
  planId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(4000).optional(),
  proposalMd: z.string().max(40_000).optional(),
  openQuestions: z.array(ExploreOpenQuestionSchema).max(6).optional(),
  changeSummary: z.string().trim().max(800).optional(),
  resolvedAnnotationIds: z.array(z.string().trim().min(1)).max(100).optional(),
  status: z.enum(["exploring", "ready"]).optional(),
  lane: z.enum(["L3_tech_explore", "L3_visual_anchor"]).optional(),
  goals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  nonGoals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  lockedDecisions: z.array(z.string().trim().min(1).max(400)).max(30).optional(),
  defaultAssumptions: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  visualAnchorRefs: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  previewHtmlPath: z.string().trim().max(400).nullable().optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  tasks: z.array(ExploreTodoTaskSchema).max(30).optional(),
});

const ExplorerAskUserArgsSchema = z.object({
  planId: z.string().trim().min(1).optional(),
  question: z.string().trim().min(1).max(4000),
  options: z.array(z.string().trim().min(1).max(240)).max(6).optional(),
});

const ExplorerReplyArgsSchema = z.object({
  text: z.string().trim().min(1).max(8000),
});

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const COORDINATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "coord_list_tickets",
    description: "列出当前项目所有工单状态、修改范围（mandate）、工作区目录与合并队列状态。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "coord_route",
    description:
      "提交结构化调度决策数组（accept 新开独立/串行工单、attach 并入在跑同工单、stop 终止工单、ignore 忽略）。可选附带 `replyText` 在同一次工具调用中向制作人返回简短调度答复，省去额外一轮 `coord_reply`。系统会自动读取并锚定制作人逐字原文作为权威依据，总控撰写 mandate/note 时仅可整理调度理解、已拍板硬约束、验收要求与「方案由 Worker 自主设计」授权，严禁篡改原话、反向改写硬约束或附带总控自己的技术方案、架构拓扑或实现路径。",
    inputSchema: {
      type: "object",
      required: ["decisions"],
      properties: {
        replyText: {
          type: "string",
          description:
            "可选：与本次路由同步发送给制作人的简短调度答复（同样受角色边界校验；填写后无需再单独调用 coord_reply）",
        },
        decisions: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["kind", "triggerId"],
            properties: {
              kind: { type: "string", enum: ["accept", "attach", "stop", "ignore", "update_deps"] },
              triggerId: { type: "string" },
              ticketId: { type: "string" },
              title: { type: "string" },
              mandate: {
                type: "string",
                description:
                  "总控对制作人诉求、已拍板决定、硬约束与验收要求的调度理解（系统会自动附带制作人逐字原文作为权威锚点；严禁反向改写硬约束、篡改原话或写入技术方案/拓扑/实现步骤）",
              },
              roleLabel: { type: "string" },
              taskType: {
                type: "string",
                enum: [...SCHEDULING_TASK_TYPES],
                description:
                  "可选兼容任务类型（design / coding / frontend_ui / art_audio / qa_verify / docs_ops / integration）",
              },
              activity: {
                type: "string",
                enum: [...DISPATCH_ACTIVITY_IDS],
                description: "可选任务活动（dispatch_coordinate / explore_decide / code_build / ui_visual / verify_review / merge_resolve / image_create / quick_assist）",
              },
              difficulty: {
                type: "string",
                enum: ["low", "medium", "high"],
                description: "可选任务难度（low / medium / high）",
              },
              requiredCapabilities: {
                type: "array",
                items: { type: "string" },
                description: "可选附加硬性模型能力需求（如 vision / image_generation / reasoning / long_context）",
              },
              requiredTags: {
                type: "array",
                items: { type: "string" },
                description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
              },
              workspaceMode: { type: "string", enum: ["isolated_worktree", "serial_shared"] },
              localKey: {
                type: "string",
                description: "可选：同批次内临时标识，供同批后续决策通过 dependsOnKeys 引用建立先后依赖",
              },
              dependsOn: {
                type: "array",
                items: { type: "string" },
                description:
                  "前置依赖工单 ID 数组；存在前置等待要求时必填，全部合入后才启动本工单（严禁仅在 mandate 口头写等待）",
              },
              dependsOnKeys: {
                type: "array",
                items: { type: "string" },
                description: "可选：引用同批次内前面 accept 项的 localKey 建立依赖关系",
              },
              dependencySpec: {
                type: "object",
                description:
                  "可选结构化依赖策略：barrier（snapshot_active=快照锁定当前活跃写工单，drain_writes=动态排空，none=默认）、barrierScope（write_tickets=排除纯调研单，all_active=含调研单）、condition（merged/settled/artifact_ready）、onFailure（hold_and_ask/fail_fast/proceed_on_settled）、explicitNoWait（明确不等现有任务时传 true）",
                properties: {
                  barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
                  barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
                  condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
                  onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
                  explicitNoWait: { type: "boolean" },
                  maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
                },
              },
              addDependsOn: {
                type: "array",
                items: { type: "string" },
                description: "update_deps 专用：追加的前置工单 ID 列表",
              },
              removeDependsOn: {
                type: "array",
                items: { type: "string" },
                description: "update_deps 专用：移除的前置工单 ID 列表",
              },
              detachBarrier: {
                type: "boolean",
                description: "update_deps 专用：是否解除当前汇聚屏障",
              },
              providerId: { type: "string" },
              modelId: { type: "string" },
              note: {
                type: "string",
                description:
                  "总控对制作人补充诉求或硬约束的调度备注（系统会自动附带制作人补充原话逐字原文；严禁反向改写或写入技术方案/实现设计）",
              },
              reason: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "coord_note",
    description:
      "向在跑工单追加只读跨工单背景事实（不扩大该工单授权范围，严禁夹带技术方案或设计决策）。",
    inputSchema: {
      type: "object",
      required: ["ticketId", "text"],
      properties: {
        ticketId: { type: "string" },
        text: { type: "string" },
      },
    },
  },
  {
    name: "coord_ask_user",
    description:
      "仅在制作人诉求存在缺失信息、歧义或待拍板硬约束时创建确认卡提问（禁止替 Worker 预拟技术方案或架构选型）。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "coord_request_status",
    description: "向指定在跑工单请求一次进展汇报。",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "coord_reply",
    description:
      "向当前对话线程汇报调度结果、工单状态、Worker 进度转呈或澄清说明（严禁输出任何技术方案、架构思路、拓扑概述、实现路径或未经工单验证的方案预告）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
];

const GLOBAL_COORDINATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "global_coord_list_projects",
    description:
      "只读列出当前制作人权限范围内所有项目的摘要（projectId / name / slug / engineType / status / activeWorkersCount / pendingDecisionCount / activeGoal / latestDigest）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "global_coord_list_tickets",
    description:
      "只读列出跨项目或指定项目的活动工单与近期已完成工单标题索引（严格按用户权限过滤）。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        status: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_project_digest",
    description:
      "只读按需读取指定项目的 CONSTRAINTS.md 与 STATE_DIGEST.md 摘要（禁止读取源码）。",
    inputSchema: {
      type: "object",
      required: ["projectId"],
      properties: {
        projectId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_ticket_report",
    description:
      "只读获取指定项目工单的结构化任务报告与交付摘要，用于跨项目进度汇报与结论转呈（严禁总控自行编造结论）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_studio_health",
    description:
      "只读获取全工作室运行态势：Worker 并发槽位占用、队列长度、在线 ACP CLI 与可用模型、订阅额度池冷却、待拍板数与项目数。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "global_coord_list_capabilities",
    description:
      "只读查询工作室通用能力包或指定项目的能力清单（slug / name / description / category / engines / taskTypes），帮助总控准确分配 taskType。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        category: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: "global_coord_read_history",
    description:
      "只读查询工作室通用总控历史会话消息（含用户发言、确认卡选择/补充自由文本与已创建项目记录），支持关键词搜索与向前分页回溯。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 60 },
        beforeMessageId: { type: "string" },
        query: { type: "string" },
        role: { type: "string", enum: ["all", "user", "dispatcher"] },
      },
    },
  },
  {
    name: "global_coord_create_project",
    description:
      "创建新的游戏项目并初始化工作区与默认调度线程（需 project_manage 权限；若传入 localPath 或 requireConfirmation=true 将弹出创建确认卡等待制作人拍板）。严禁在 idea 中夹带技术方案或架构设计。",
    inputSchema: {
      type: "object",
      required: ["name", "idea"],
      properties: {
        name: { type: "string", description: "项目名称（1-80 字符）" },
        idea: {
          type: "string",
          description: "制作人原始游戏想法或项目定位摘要（严禁写入技术方案或架构设计）",
        },
        engineType: {
          type: "string",
          enum: ["unity", "unreal", "godot", "web", "custom"],
        },
        genre: {
          type: "string",
          enum: ["tower_defense", "roguelike", "card", "puzzle", "adventure", "custom"],
        },
        artStyle: { type: "string" },
        localPath: {
          type: "string",
          description: "可选本地已有工程路径；填写时将自动弹确认卡由制作人核对路径",
        },
        autoStart: {
          type: "boolean",
          description: "默认 false；如由全局调度创建后继续用 global_coord_route 派单请保持 false",
        },
        requireConfirmation: { type: "boolean" },
        triggerId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_update_project_status",
    description:
      "非破坏性调整项目生命周期状态（active / paused / archived），绝不删除代码或磁盘文件（需 project_manage 权限）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "status"],
      properties: {
        projectId: { type: "string" },
        status: { type: "string", enum: ["active", "paused", "archived"] },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_route",
    description:
      "提交跨项目调度决策数组（每条 accept/attach/stop 必须显式携带 projectId），可选附带 `replyText` 一步回复。系统会自动读取并锚定制作人逐字原文作为权威依据；严禁反向改写硬约束、篡改原话或输出技术方案、架构思路、拓扑或分步实现计划；具体方案归属目标项目 Worker 自主设计。",
    inputSchema: {
      type: "object",
      required: ["decisions"],
      properties: {
        replyText: { type: "string" },
        decisions: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["kind", "triggerId"],
            properties: {
              kind: { type: "string", enum: ["accept", "attach", "stop", "ignore", "update_deps"] },
              triggerId: { type: "string" },
              projectId: { type: "string" },
              ticketId: { type: "string" },
              title: { type: "string" },
              mandate: { type: "string" },
              roleLabel: { type: "string" },
              taskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
              activity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
              difficulty: { type: "string", enum: ["low", "medium", "high"] },
              requiredCapabilities: { type: "array", items: { type: "string" } },
              requiredTags: {
                type: "array",
                items: { type: "string" },
                description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
              },
              workspaceMode: { type: "string", enum: ["isolated_worktree", "serial_shared"] },
              localKey: { type: "string", description: "可选：同项目同批临时键，供 dependsOnKeys 引用" },
              dependsOn: {
                type: "array",
                items: { type: "string" },
                description: "前置依赖工单 ID 数组（存在等待语义时必填）",
              },
              dependsOnKeys: {
                type: "array",
                items: { type: "string" },
                description: "引用同项目同批 accept 的 localKey",
              },
              dependencySpec: {
                type: "object",
                description:
                  "可选依赖策略：barrier（none/snapshot_active/drain_writes）、barrierScope（write_tickets/all_active）、condition、onFailure、explicitNoWait",
                properties: {
                  barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
                  barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
                  condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
                  onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
                  explicitNoWait: { type: "boolean" },
                  maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
                },
              },
              addDependsOn: { type: "array", items: { type: "string" } },
              removeDependsOn: { type: "array", items: { type: "string" } },
              detachBarrier: { type: "boolean" },
              providerId: { type: "string" },
              modelId: { type: "string" },
              note: { type: "string" },
              reason: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "global_coord_note",
    description:
      "向指定项目的在跑工单追加只读背景事实（不扩大授权范围，严禁夹带技术方案或设计决策）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId", "text"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
        text: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_retry_ticket",
    description:
      "重新排队重试指定项目下失败、受阻或已停止的工单并唤起 Worker 继续执行。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_request_status",
    description: "向指定项目正在运行的 Worker 工单请求一次即时进展汇报。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_ask_user",
    description:
      "当全局指令未明确目标项目或缺失关键业务约束时创建确认卡提问（禁止盲猜项目，禁止替 Worker 拟定技术选项）。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
        kind: { type: "string", enum: ["project_disambiguation", "clarification"] },
      },
    },
  },
  {
    name: "global_coord_reply",
    description:
      "向全局通用调度会话汇报跨项目状态汇总或澄清说明（严禁输出任何技术方案、架构思路、拓扑或实现预告）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
];

function buildTaskReportMcpJsonSchema(extraDescription?: string): Record<string, unknown> {
  return {
    type: "object",
    description:
      extraDescription ||
      "类型化结构化任务报告（收口至独立任务报告体系，不污染 Wiki）：请按任务性质选择 reportType 并填写对应 typedData，让制作人一眼看清做法、关键决策点与效果。",
    properties: {
      reportType: {
        type: "string",
        enum: [...TASK_REPORT_TYPES],
        description:
          "任务报告类型：engineering_feature（功能架构）/ bugfix_investigation（缺陷修复）/ ui_ux_craft（界面交互）/ art_asset（美术视听）/ game_design（玩法策划）/ research_evaluation（调研评估）/ qa_verification（QA验收）/ release_ops（发布运维）",
      },
      executiveSummary: {
        type: "string",
        description: "1-2 句任务核心总结（做了什么、怎么做的、效果如何）",
      },
      decisions: {
        type: "array",
        items: {
          type: "object",
          required: ["title", "decision"],
          properties: {
            title: { type: "string" },
            decision: { type: "string" },
            rationale: { type: "string" },
            alternatives: { type: "array", items: { type: "string" } },
            owner: {
              type: "string",
              enum: ["producer", "worker", "constraint", "team"],
            },
          },
        },
      },
      technicalChoices: {
        type: "array",
        items: {
          type: "object",
          required: ["topic", "chosen", "rationale"],
          properties: {
            topic: { type: "string" },
            chosen: { type: "string" },
            alternatives: { type: "array", items: { type: "string" } },
            rationale: { type: "string" },
            tradeoffs: { type: "string" },
          },
        },
      },
      architecture: {
        type: "object",
        properties: {
          overview: { type: "string" },
          modules: {
            type: "array",
            items: {
              type: "object",
              required: ["name", "responsibility"],
              properties: {
                name: { type: "string" },
                responsibility: { type: "string" },
                paths: { type: "array", items: { type: "string" } },
              },
            },
          },
          dataFlow: { type: "string" },
          boundaries: { type: "array", items: { type: "string" } },
          diagramMermaid: { type: "string" },
        },
      },
      implementation: {
        type: "object",
        properties: {
          approach: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          changedFiles: { type: "array", items: { type: "string" } },
        },
      },
      outcome: {
        type: "object",
        properties: {
          achieved: { type: "string" },
          metrics: { type: "array", items: { type: "string" } },
          verification: { type: "string" },
          risksOrFollowups: { type: "array", items: { type: "string" } },
        },
      },
      typedData: {
        type: "object",
        description: "与 reportType 对应的领域专属数据（非本领域留空即可）",
        properties: {
          bugfix: {
            type: "object",
            properties: {
              symptom: { type: "string" },
              reproductionSteps: { type: "array", items: { type: "string" } },
              rootCause: { type: "string" },
              fixStrategy: { type: "string" },
              regressionChecks: { type: "array", items: { type: "string" } },
              blastRadius: { type: "string" },
            },
          },
          uiUx: {
            type: "object",
            properties: {
              visualDirection: { type: "string" },
              interactionChanges: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    area: { type: "string" },
                    before: { type: "string" },
                    after: { type: "string" },
                    rationale: { type: "string" },
                  },
                },
              },
              designTokensOrStyles: { type: "array", items: { type: "string" } },
              responsiveAndThemeChecks: { type: "array", items: { type: "string" } },
              visualShowcasePaths: { type: "array", items: { type: "string" } },
            },
          },
          artAudio: {
            type: "object",
            properties: {
              creativeDirection: { type: "string" },
              styleRationale: { type: "string" },
              assetSpecs: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    assetType: {
                      type: "string",
                      enum: ["2d", "3d", "vfx", "ui", "audio", "shader", "other"],
                    },
                    path: { type: "string" },
                    specs: { type: "string" },
                    notes: { type: "string" },
                  },
                },
              },
              productionPipeline: { type: "string" },
              engineIntegrationNotes: { type: "string" },
              reviewChecklist: { type: "array", items: { type: "string" } },
            },
          },
          design: {
            type: "object",
            properties: {
              designGoals: { type: "array", items: { type: "string" } },
              coreMechanics: { type: "string" },
              balanceAndFormulas: { type: "string" },
              requirementStates: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    item: { type: "string" },
                    state: { type: "string", enum: ["locked", "target", "assumption"] },
                    note: { type: "string" },
                  },
                },
              },
              playerFlowOrScenarios: { type: "array", items: { type: "string" } },
              openQuestions: { type: "array", items: { type: "string" } },
            },
          },
          research: {
            type: "object",
            properties: {
              researchQuestions: { type: "array", items: { type: "string" } },
              methodology: { type: "string" },
              findings: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    claim: { type: "string" },
                    evidence: { type: "string" },
                    confidence: { type: "string", enum: ["verified", "inferred", "pending"] },
                  },
                },
              },
              optionsComparison: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    option: { type: "string" },
                    pros: { type: "array", items: { type: "string" } },
                    cons: { type: "array", items: { type: "string" } },
                    verdict: { type: "string", enum: ["recommended", "viable", "rejected"] },
                  },
                },
              },
              recommendation: { type: "string" },
              nextActions: { type: "array", items: { type: "string" } },
            },
          },
          qa: {
            type: "object",
            properties: {
              verdict: { type: "string", enum: ["pass", "conditional_pass", "fail"] },
              testScope: { type: "string" },
              testMatrix: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    area: { type: "string" },
                    method: { type: "string" },
                    result: { type: "string", enum: ["pass", "fail", "skipped"] },
                    evidence: { type: "string" },
                  },
                },
              },
              defects: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    severity: { type: "string", enum: ["hard_fail", "p1", "p2"] },
                    title: { type: "string" },
                    detail: { type: "string" },
                    status: { type: "string", enum: ["open", "fixed", "waived"] },
                  },
                },
              },
              coverageSummary: { type: "string" },
            },
          },
          releaseOps: {
            type: "object",
            properties: {
              releaseScope: { type: "string" },
              changeLog: { type: "array", items: { type: "string" } },
              artifacts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    target: { type: "string" },
                    status: { type: "string" },
                    notes: { type: "string" },
                  },
                },
              },
              operationsSteps: { type: "array", items: { type: "string" } },
              rollbackPlan: { type: "string" },
            },
          },
        },
      },
      processArtifactPaths: {
        type: "array",
        items: { type: "string" },
      },
      wikiDocsUpdated: {
        type: "array",
        items: { type: "string" },
      },
    },
  };
}

const TASK_REPORT_MCP_JSON_SCHEMA: Record<string, unknown> = buildTaskReportMcpJsonSchema();

const WORKER_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_context",
    description: "读取当前工单任务书、附加要求、只读背景备注与上游上下文。",
    inputSchema: {
      type: "object",
      properties: {
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "worker_report",
    description:
      "汇报工单状态（progress/ready/blocked/failed/dropped），需要人类拍板时传 humanAction；结单（state='ready'）时建议附带结构化 taskReport（含决策、实施、技术选型与理由、达成效果、整体架构设计）。",
    inputSchema: {
      type: "object",
      required: ["state", "summary"],
      properties: {
        state: { type: "string", enum: ["progress", "ready", "blocked", "failed", "dropped"] },
        summary: { type: "string" },
        humanAction: {
          type: "string",
          description: "可选：需要制作人拍板/确认的问题；无需人类介入时省略该字段。",
        },
        deliverables: { type: "array", items: { type: "string" } },
        taskReport: TASK_REPORT_MCP_JSON_SCHEMA,
      },
    },
  },
  {
    name: "worker_handback",
    description: "当被合并/追加的新消息超出当前工单范围时，原样退回总控重新拆单。",
    inputSchema: {
      type: "object",
      required: ["triggerId", "reason"],
      properties: {
        triggerId: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "worker_request_merge",
    description:
      "在隔离 Worktree 完成开发提交并通过自测后，正式提交本地合入队列等待 L0 门禁与合入主干；建议附带结构化 taskReport 沉淀决策、实施方案、技术选型理由、最终效果与架构设计。",
    inputSchema: {
      type: "object",
      required: ["summary"],
      properties: {
        summary: { type: "string" },
        verificationEvidence: { type: "string" },
        taskReport: TASK_REPORT_MCP_JSON_SCHEMA,
      },
    },
  },
  {
    name: "worker_check_inputs",
    description: "拉取工单运行期间新到但尚未读取的追单（attach/note/human_reply）输入并标记已读。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "worker_read_session",
    description:
      "按 seq 游标只读分页回看当前工单的历史对话与汇报（跨 CLI 交接后按需查阅前序细节，默认只读对话避免噪音）。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在当前工单持久化历史对话与工具轨迹中按关键词检索相关片段。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "worker_consult_peer",
    description:
      "跨 CLI 发起一次严格只读的专家会诊（目标 CLI 不可修改工作区），仅在遇到复杂架构、并发或领域难题需要第二意见时按需调用。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
        targetTaskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
        targetActivity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        focusFiles: { type: "array", items: { type: "string" } },
        screenshotPaths: { type: "array", items: { type: "string" } },
        includeTicketImages: { type: "boolean" },
      },
    },
  },
  {
    name: "worker_request_review",
    description:
      "合入前主动请求异构 CLI / 模型进行只读独立盲审（基于工单原始需求与 Git Diff，返回结构化 verdict 与 findings）。",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        focusAreas: { type: "array", items: { type: "string" } },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        visualReview: { type: "boolean" },
        screenshotPaths: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "worker_delegate_stage",
    description:
      "在当前阶段提交完毕后，把同一隔离 Worktree 单写者安全交棒给更擅长下一阶段（如前端 UI / 测试 / 视觉资产）的目标 CLI/模型继续完成并合入。",
    inputSchema: {
      type: "object",
      required: ["handoffSummary", "nextStageMandate"],
      properties: {
        handoffSummary: { type: "string" },
        nextStageMandate: { type: "string" },
        targetTaskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
        targetActivity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
        difficulty: { type: "string", enum: ["low", "medium", "high"] },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
      },
    },
  },
];

const PEER_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_session",
    description: "只读分页查看当前工单的历史对话与汇报（供专家会诊/盲审了解上下文）。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在当前工单持久化历史记录中搜索关键词。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
];

const INTEGRATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_session",
    description: "只读分页查看待合入工单的前序执行对话与阶段汇报。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在待合入工单的历史对话与工具记录中搜索关键词。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "integrator_report_resolved",
    description:
      "在合入工作区解决完非功能性冲突或门禁问题、清理全部冲突标记并验证提交后，通知合并队列继续自动合入。",
    inputSchema: {
      type: "object",
      required: ["summary"],
      properties: {
        summary: { type: "string" },
        conflictCategory: {
          type: "string",
          enum: ["non_functional", "gate_failure"],
        },
      },
    },
  },
  {
    name: "integrator_escalate",
    description:
      "上报无法由当前轮次自动解决的问题：仅当两侧修改在功能行为上确有冲突时传 conflictType='functional_conflict'（跳过升档直报制作人）；若功能上不冲突但当前档位解决不了，传 conflictType='needs_escalation' 触发能力升档再试；已升档仍无法解决传 'technical_unresolved'。",
    inputSchema: {
      type: "object",
      required: ["reason"],
      properties: {
        reason: { type: "string" },
        conflictType: {
          type: "string",
          enum: ["functional_conflict", "needs_escalation", "technical_unresolved"],
        },
        functionalConflictPoints: {
          type: "array",
          items: {
            type: "object",
            required: ["featureArea", "incomingBehavior", "mainlineBehavior"],
            properties: {
              featureArea: { type: "string" },
              incomingBehavior: { type: "string" },
              mainlineBehavior: { type: "string" },
              tradeOff: { type: "string" },
            },
          },
        },
        attemptedSteps: { type: "string" },
        recommendedAction: { type: "string" },
      },
    },
  },
];

const EXPLORER_TOOLS: McpToolDefinition[] = [
  {
    name: "explorer_update_plan",
    description:
      "在 C2 只读创意探索期间创建或原地修订当前项目的创意报告（proposalMd 写完整创意构想与方案权衡，openQuestions 放最多 3 个待确认分歧，tasks 写结构化拟拆分工单清单，changeSummary 与 resolvedAnnotationIds 记录本轮修订吸纳了哪些批注）。不要把长篇创意内容发往主总控对话。",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        planId: { type: "string" },
        title: { type: "string" },
        summary: { type: "string" },
        proposalMd: { type: "string" },
        changeSummary: { type: "string" },
        resolvedAnnotationIds: { type: "array", items: { type: "string" } },
        openQuestions: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "question"],
            properties: {
              id: { type: "string" },
              question: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              recommendedOption: { type: "string" },
              selectedOption: { type: ["string", "null"] },
              resolved: { type: "boolean" },
            },
          },
        },
        status: { type: "string", enum: ["exploring", "ready"] },
        lane: { type: "string", enum: ["L3_tech_explore", "L3_visual_anchor"] },
        goals: { type: "array", items: { type: "string" } },
        nonGoals: { type: "array", items: { type: "string" } },
        lockedDecisions: { type: "array", items: { type: "string" } },
        defaultAssumptions: { type: "array", items: { type: "string" } },
        visualAnchorRefs: { type: "array", items: { type: "string" } },
        previewHtmlPath: { type: ["string", "null"] },
        acceptanceCriteria: { type: "array", items: { type: "string" } },
        tasks: {
          type: "array",
          items: {
            type: "object",
            required: ["key", "title", "goal"],
            properties: {
              key: { type: "string" },
              title: { type: "string" },
              goal: { type: "string" },
              roleLabel: { type: "string" },
              taskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
              activity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
              difficulty: { type: "string", enum: ["low", "medium", "high"] },
              requiredCapabilities: { type: "array", items: { type: "string" } },
              executionGranularity: { type: "string", enum: ["ticket", "substep"] },
              targetFiles: { type: "array", items: { type: "string" } },
              dependsOnKeys: { type: "array", items: { type: "string" } },
              acceptanceCriteria: { type: "array", items: { type: "string" } },
              verificationCommand: { type: "string" },
              selected: { type: "boolean" },
            },
          },
        },
      },
    },
  },
  {
    name: "explorer_ask_user",
    description:
      "将最多 3 个关键待拍板问题收纳进创意报告的「待确认决策」区（不会在主总控对话流刷出决策卡）。首个选项附带推荐默认。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        planId: { type: "string" },
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "explorer_reply",
    description: "将简短修订说明写入创意报告内部（不会向主总控对话流插入长文气泡）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
];

const BOT_TOOLS: McpToolDefinition[] = [
  { name: "org_members", description: "列出项目内当前启用的成员及角色/汇报关系。", inputSchema: { type: "object", properties: {} } },
  { name: "org_item_list", description: "列出项目 Work Items（可选按状态或认领人过滤）。", inputSchema: { type: "object", properties: { status: { type: "string" }, assigneeMemberId: { type: "string" } } } },
  { name: "org_item_show", description: "查看单个 Work Item 详情、清单与关联工单。", inputSchema: { type: "object", required: ["itemId"], properties: { itemId: { type: "string" } } } },
  { name: "org_thread_read", description: "读取当前可见讨论线程的消息。", inputSchema: { type: "object", properties: { threadId: { type: "string" } } } },
  { name: "org_inbox", description: "查看当前 Bot 成员的收件箱投递。", inputSchema: { type: "object", properties: {} } },
  { name: "org_ticket_status", description: "查询项目 CLI 工单状态（只读）。", inputSchema: { type: "object", properties: { ticketId: { type: "string" } } } },
  { name: "org_report_read", description: "读取工单结构化任务报告。", inputSchema: { type: "object", required: ["ticketId"], properties: { ticketId: { type: "string" } } } },
  { name: "org_explore_read", description: "读取项目 C2 只读探索方案。", inputSchema: { type: "object", properties: {} } },
  { name: "org_read_doc", description: "（R1）只读查阅白名单项目文档（≤16KB，自动脱敏）。", inputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } },
  { name: "org_read_artifact", description: "（R1）只读查阅本项目交付产物元数据与文本预览。", inputSchema: { type: "object", required: ["artifactId"], properties: { artifactId: { type: "string" } } } },
  { name: "org_read_diff_summary", description: "（R2）只读查看 git diff --stat 或受控文件切片（≤200行）。", inputSchema: { type: "object", properties: { ticketId: { type: "string" }, path: { type: "string" }, startLine: { type: "number" }, endLine: { type: "number" } } } },
  { name: "org_send", description: "向成员或线程发送协调消息（status 永不唤醒，assign 仅限下级）。", inputSchema: { type: "object", required: ["bodyMd"], properties: { msgType: { type: "string" }, threadId: { type: "string" }, subject: { type: "string" }, bodyMd: { type: "string" }, recipientMemberIds: { type: "array", items: { type: "string" } }, workItemId: { type: "string" }, replyToMessageId: { type: "string" } } } },
  { name: "org_reply", description: "回复指定消息。", inputSchema: { type: "object", required: ["bodyMd"], properties: { replyToMessageId: { type: "string" }, threadId: { type: "string" }, bodyMd: { type: "string" } } } },
  { name: "org_ask_human", description: "就 Work Item 向人类成员发起 needs_you 决策卡。", inputSchema: { type: "object", required: ["itemId", "question"], properties: { itemId: { type: "string" }, targetMemberId: { type: "string" }, question: { type: "string" }, options: { type: "array", items: { type: "string" } }, recommendedIndex: { type: "number" }, multiSelect: { type: "boolean" } } } },
  { name: "org_item_add", description: "创建新的 Work Item（必须包含 doneMeans）。", inputSchema: { type: "object", required: ["title"], properties: { title: { type: "string" }, descriptionMd: { type: "string" }, doneMeans: { type: "string" }, itemType: { type: "string" }, priority: { type: "string" }, parentItemId: { type: "string" }, assigneeMemberId: { type: "string" } } } },
  { name: "org_item_set", description: "更新 Work Item 字段或流转状态（带乐观锁 expectedVersion）。", inputSchema: { type: "object", required: ["itemId", "expectedVersion"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, status: { type: "string" }, title: { type: "string" }, descriptionMd: { type: "string" }, doneMeans: { type: "string" }, progressPct: { type: "number" }, waitingNote: { type: "string" }, blockedReason: { type: "string" }, reason: { type: "string" } } } },
  { name: "org_item_comment", description: "在 Work Item 追加评论记录。", inputSchema: { type: "object", required: ["itemId", "bodyMd"], properties: { itemId: { type: "string" }, bodyMd: { type: "string" } } } },
  { name: "org_item_link", description: "在 Work Item 上添加关联引用。", inputSchema: { type: "object", required: ["itemId", "kind", "ref"], properties: { itemId: { type: "string" }, kind: { type: "string" }, ref: { type: "string" } } } },
  { name: "org_item_done", description: "标记 Work Item 为已完成。", inputSchema: { type: "object", required: ["itemId", "expectedVersion"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, force: { type: "boolean" }, reason: { type: "string" } } } },
  { name: "org_item_cancel", description: "取消 Work Item（需填写原因）。", inputSchema: { type: "object", required: ["itemId", "expectedVersion", "reason"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, reason: { type: "string" } } } },
  { name: "org_route_ticket", description: "为 Work Item 派发 CLI Worker 执行工单（禁止在 mandate 中夹带技术方案预览）。", inputSchema: { type: "object", required: ["itemId", "title", "mandate"], properties: { itemId: { type: "string" }, title: { type: "string" }, mandate: { type: "string" }, roleLabel: { type: "string" }, taskType: { type: "string" }, providerId: { type: "string" }, modelId: { type: "string" } } } },
  { name: "org_explore", description: "发起只读 Explorer 探索计划。", inputSchema: { type: "object", required: ["goal"], properties: { goal: { type: "string" } } } },
  { name: "org_retry_ticket", description: "重试已失败的工单。", inputSchema: { type: "object", required: ["ticketId"], properties: { ticketId: { type: "string" } } } },
  { name: "org_stop_ticket", description: "停止运行中的工单。", inputSchema: { type: "object", required: ["ticketId"], properties: { ticketId: { type: "string" }, reason: { type: "string" } } } },
  { name: "org_propose_member", description: "提议新增项目成员（须经具备 manage_org 权限的人类审批，绝不直接创建）。", inputSchema: { type: "object", required: ["displayName"], properties: { kind: { type: "string" }, templateIdOrSlug: { type: "string" }, archetypeId: { type: "string" }, displayName: { type: "string" }, title: { type: "string" }, orgRole: { type: "string" }, purposeMd: { type: "string" }, reportsToMemberId: { type: "string" } } } },
];

export const BOT_TOOL_NAMES: readonly string[] = ALL_GSORG_TOOL_NAMES;

const TOOLS_BY_ROLE: Record<SessionRole, McpToolDefinition[]> = {
  coordinator: COORDINATOR_TOOLS,
  global_coordinator: GLOBAL_COORDINATOR_TOOLS,
  explorer: EXPLORER_TOOLS,
  worker: WORKER_TOOLS,
  integrator: INTEGRATOR_TOOLS,
  peer: PEER_TOOLS,
  bot: BOT_TOOLS,
};

const TOOL_NAMES_BY_ROLE: Record<SessionRole, Set<string>> = {
  coordinator: new Set(COORDINATOR_TOOLS.map((t) => t.name)),
  global_coordinator: new Set(GLOBAL_COORDINATOR_TOOLS.map((t) => t.name)),
  explorer: new Set(EXPLORER_TOOLS.map((t) => t.name)),
  worker: new Set(WORKER_TOOLS.map((t) => t.name)),
  integrator: new Set(INTEGRATOR_TOOLS.map((t) => t.name)),
  peer: new Set(PEER_TOOLS.map((t) => t.name)),
  bot: new Set(BOT_TOOLS.map((t) => t.name)),
};

export const COORDINATOR_TOOL_NAMES: readonly string[] = COORDINATOR_TOOLS.map(
  (t) => t.name,
);

export type PluginMcpRpcHandler = (
  body: Record<string, unknown>,
  caller?: StudioPluginMcpCallerContext,
) => Promise<Record<string, unknown> | null>;

/** 通用插件 MCP 服务提供方（严格禁止向总控角色暴露，严守 CONSTRAINTS §5） */
export interface PluginMcpProvider {
  pluginId: string;
  serverName: string;
  allowedRoles: ReadonlySet<SessionRole>;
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

const COORDINATOR_FORBIDDEN_ROLES = new Set<SessionRole>([
  "coordinator",
  "global_coordinator",
  "bot",
]);

const AGENT_CLI_FORBIDDEN_ROLES = new Set<SessionRole>([
  "coordinator",
  "global_coordinator",
  "explorer",
  "peer",
  "bot",
]);

/**
 * Idempotently append short CLI usage hints for plugin Agent CLIs mounted on
 * worker/integrator roles. Coordinator, global_coordinator, explorer, and peer
 * prompts are NEVER modified.
 */
export function appendPluginAgentPromptHints(
  prompt: string,
  role: SessionRole,
  promptHints: ReadonlyArray<string>,
): string {
  if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return prompt;
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const h of promptHints) {
    const raw = h.trim();
    if (!raw || seen.has(raw) || prompt.includes(raw)) continue;
    seen.add(raw);
    hints.push(raw);
  }
  if (hints.length === 0) return prompt;
  return `${prompt}\n\n${hints.join("\n\n")}`;
}

/**
 * Idempotently append short capability hints for plugin MCP servers mounted on
 * non-coordinator roles. Coordinator/global_coordinator prompts are NEVER modified.
 */
export function appendPluginMcpPromptHints(
  prompt: string,
  role: SessionRole,
  pluginServers: ReadonlyArray<{ serverName: string; promptHint?: string | null }>,
): string {
  if (COORDINATOR_FORBIDDEN_ROLES.has(role)) return prompt;
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const ps of pluginServers) {
    const raw = ps.promptHint?.trim();
    if (!raw || seen.has(raw) || prompt.includes(raw)) continue;
    seen.add(raw);
    hints.push(raw);
  }
  if (hints.length === 0) return prompt;
  return `${prompt}\n\n## 可用插件扩展工具\n${hints.join("\n\n")}`;
}

export interface SchedulingMcpGatewayDeps {
  engine: SchedulingEngine;
  mergeQueue: MergeQueueService;
  streamStore?: WorkerStreamStore;
  callbacks?: SchedulingMcpCallbacks;
  getOutputLanguage?: () => OutputLanguage;
  dataDir?: string;
}

/**
 * Loopback-only HTTP MCP & Agent CLI RPC server hosting strictly role-isolated
 * tools for coordinator, worker, and integrator ACP sessions.
 */
export class SchedulingMcpGateway {
  private readonly tokens = new Map<string, ScopedMcpTokenRecord>();
  private readonly sseClients = new Set<http.ServerResponse>();
  private readonly toolsListedTokens = new Set<string>();
  private readonly toolsListedWaiters = new Map<
    string,
    Array<(ready: boolean) => void>
  >();
  private readonly callbacks: SchedulingMcpCallbacks;
  private readonly pluginMcpProviders = new Map<string, PluginMcpProvider>();
  private readonly agentCliProviders = new Map<string, PluginAgentCliProvider>();
  private readonly agentCliByRoute = new Map<string, PluginAgentCliProvider>();
  private botToolHandler:
    | ((session: ScopedMcpTokenRecord, toolName: string, args: Record<string, unknown>) => Promise<unknown>)
    | null = null;

  setBotToolHandler(
    handler:
      | ((session: ScopedMcpTokenRecord, toolName: string, args: Record<string, unknown>) => Promise<unknown>)
      | null,
  ): void {
    this.botToolHandler = handler;
  }
  private server: http.Server | null = null;
  private unixServer: http.Server | null = null;
  private unixSocketPath: string | null = null;
  private localBrowserCliToken: string | null = null;
  private localBrowserCliConfigPath: string | null = null;
  private readonly localAgentCliStates = new Map<
    string,
    { token: string; configPath: string }
  >();
  private boundPort: number | null = null;

  constructor(private readonly deps: SchedulingMcpGatewayDeps) {
    this.callbacks = deps.callbacks ?? {};
  }

  /** 注册通用插件 MCP 服务提供方（路径：/mcp/plugins/:pluginId/:token） */
  registerPluginMcpProvider(provider: PluginMcpProvider): void {
    this.pluginMcpProviders.set(provider.pluginId, provider);
  }

  unregisterPluginMcpProvider(pluginId: string): void {
    this.pluginMcpProviders.delete(pluginId);
  }

  /** 注册通用插件 Agent CLI RPC 提供方（路径：/agent/:routeName/rpc） */
  registerAgentCliProvider(provider: PluginAgentCliProvider): void {
    this.agentCliProviders.set(provider.pluginId, provider);
    this.agentCliByRoute.set(provider.routeName, provider);
    if (provider.routeName === "browser" && this.boundPort !== null) {
      this.syncLocalBrowserCliConfig();
    } else if (provider.routeName === "preview" && this.boundPort !== null) {
      this.syncLocalAgentCliConfig("preview", "preview-cli.json");
    }
  }

  unregisterAgentCliProvider(pluginId: string): void {
    const existing = this.agentCliProviders.get(pluginId);
    if (existing) {
      this.agentCliByRoute.delete(existing.routeName);
    }
    this.agentCliProviders.delete(pluginId);
    if (existing?.routeName === "browser") {
      this.cleanupLocalBrowserCliConfig();
    } else if (existing?.routeName === "preview") {
      this.cleanupLocalAgentCliConfig("preview");
    }
  }

  private isAgentCliAllowedForRole(
    provider: PluginAgentCliProvider,
    role: SessionRole,
  ): boolean {
    if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return false;
    return provider.allowedRoles.has(role);
  }

  listAvailableAgentCliForRole(role: SessionRole): PluginAgentCliProvider[] {
    if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return [];
    const out: PluginAgentCliProvider[] = [];
    for (const provider of this.agentCliProviders.values()) {
      if (!this.isAgentCliAllowedForRole(provider, role)) continue;
      if (!provider.isEnabled()) continue;
      out.push(provider);
    }
    return out;
  }

  getAgentCliEndpoint(routeName: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/agent/${encodeURIComponent(routeName)}/rpc`;
  }

  getAgentSocketPath(): string | null {
    return this.unixSocketPath;
  }

  buildAgentCliSessionInjection(
    role: SessionRole,
    token: string,
    ctx: { projectId: string; ticketId?: string; assignmentId?: string },
  ): {
    extraEnv: Record<string, string>;
    prependPathDirs: string[];
    promptHints: string[];
  } {
    const providers = this.listAvailableAgentCliForRole(role);
    if (providers.length === 0 || this.boundPort === null) {
      return { extraEnv: {}, prependPathDirs: [], promptHints: [] };
    }
    const extraEnv: Record<string, string> = {};
    const prependPathDirs: string[] = [];
    const promptHints: string[] = [];
    for (const provider of providers) {
      const endpoint = this.getAgentCliEndpoint(provider.routeName);
      const binDir = provider.resolveBinDir?.();
      if (binDir) prependPathDirs.push(binDir);
      if (provider.buildEnv) {
        Object.assign(
          extraEnv,
          provider.buildEnv({
            endpoint,
            socketPath: this.unixSocketPath,
            token,
            role,
            projectId: ctx.projectId,
            ticketId: ctx.ticketId,
            assignmentId: ctx.assignmentId,
          }),
        );
      }
      const hint = provider.getPromptHint?.(role)?.trim();
      if (hint) promptHints.push(hint);
    }
    return { extraEnv, prependPathDirs, promptHints };
  }

  private syncLocalBrowserCliConfig(): void {
    if (!this.deps.dataDir || this.boundPort === null) return;
    if (!this.agentCliByRoute.has("browser")) return;
    const runDir = path.join(this.deps.dataDir, "run");
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    if (!this.localBrowserCliToken || !this.tokens.has(this.localBrowserCliToken)) {
      this.localBrowserCliToken = this.issueToken({
        role: "worker",
        projectId: "local-cli",
        isLocalCli: true,
      });
    }
    const cfgPath = path.join(runDir, "browser-cli.json");
    const payload = {
      schemaVersion: 1,
      pid: process.pid,
      endpoint: this.getAgentCliEndpoint("browser"),
      socketPath: this.unixSocketPath,
      token: this.localBrowserCliToken,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(cfgPath, 0o600);
      } catch {
        // ignore chmod errors on restricted filesystems
      }
    }
    this.localBrowserCliConfigPath = cfgPath;
  }

  private cleanupLocalBrowserCliConfig(): void {
    if (this.localBrowserCliToken) {
      this.revokeToken(this.localBrowserCliToken);
      this.localBrowserCliToken = null;
    }
    if (this.localBrowserCliConfigPath && fs.existsSync(this.localBrowserCliConfigPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(this.localBrowserCliConfigPath, "utf8"),
        ) as { pid?: number };
        if (!raw.pid || raw.pid === process.pid) {
          fs.rmSync(this.localBrowserCliConfigPath, { force: true });
        }
      } catch {
        fs.rmSync(this.localBrowserCliConfigPath, { force: true });
      }
    }
    this.localBrowserCliConfigPath = null;
  }

  private syncLocalAgentCliConfig(routeName: string, fileName: string): void {
    if (!this.deps.dataDir || this.boundPort === null) return;
    if (!this.agentCliByRoute.has(routeName)) return;
    const runDir = path.join(this.deps.dataDir, "run");
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    let existing = this.localAgentCliStates.get(routeName);
    if (!existing || !this.tokens.has(existing.token)) {
      const token = this.issueToken({
        role: "worker",
        projectId: "local-cli",
        isLocalCli: true,
      });
      existing = { token, configPath: path.join(runDir, fileName) };
      this.localAgentCliStates.set(routeName, existing);
    }
    const payload = {
      schemaVersion: 1,
      pid: process.pid,
      endpoint: this.getAgentCliEndpoint(routeName),
      socketPath: this.unixSocketPath,
      token: existing.token,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(existing.configPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(existing.configPath, 0o600);
      } catch {
        // ignore chmod errors on restricted filesystems
      }
    }
  }

  private cleanupLocalAgentCliConfig(routeName: string): void {
    const existing = this.localAgentCliStates.get(routeName);
    if (!existing) return;
    this.localAgentCliStates.delete(routeName);
    this.revokeToken(existing.token);
    if (fs.existsSync(existing.configPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(existing.configPath, "utf8"),
        ) as { pid?: number };
        if (!raw.pid || raw.pid === process.pid) {
          fs.rmSync(existing.configPath, { force: true });
        }
      } catch {
        fs.rmSync(existing.configPath, { force: true });
      }
    }
  }

  private isPluginMcpAllowedForRole(
    provider: PluginMcpProvider,
    role: SessionRole,
  ): boolean {
    if (COORDINATOR_FORBIDDEN_ROLES.has(role)) return false;
    return provider.allowedRoles.has(role);
  }

  listAvailablePluginMcpServersForRole(
    role: SessionRole,
  ): Array<{
    pluginId: string;
    serverName: string;
    getUrl: (token: string) => string;
    promptHint: string | null;
  }> {
    const out: Array<{
      pluginId: string;
      serverName: string;
      getUrl: (token: string) => string;
      promptHint: string | null;
    }> = [];
    for (const provider of this.pluginMcpProviders.values()) {
      if (!this.isPluginMcpAllowedForRole(provider, role)) continue;
      if (!provider.isEnabled()) continue;
      out.push({
        pluginId: provider.pluginId,
        serverName: provider.serverName,
        getUrl: (token: string) => this.getPluginMcpUrl(provider.pluginId, token),
        promptHint: provider.getPromptHint?.(role)?.trim() || null,
      });
    }
    return out;
  }

  getPluginMcpUrl(pluginId: string, token: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/mcp/plugins/${encodeURIComponent(pluginId)}/${token}`;
  }

  async start(): Promise<{ port: number; baseUrl: string }> {
    if (this.server && this.boundPort !== null) {
      return { port: this.boundPort, baseUrl: `http://127.0.0.1:${this.boundPort}` };
    }
    const srv = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        srv.removeListener("error", reject);
        resolve();
      });
    });
    const addr = srv.address();
    if (!addr || typeof addr === "string") {
      srv.close();
      throw new Error("Failed to bind loopback port for SchedulingMcpGateway");
    }
    this.server = srv;
    this.boundPort = addr.port;

    if (this.deps.dataDir && process.platform !== "win32") {
      const runDir = path.join(this.deps.dataDir, "run");
      fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
      const sockPath = path.join(runDir, "gs-browser-agent.sock");
      if (Buffer.byteLength(sockPath, "utf8") < 100) {
        try {
          if (fs.existsSync(sockPath)) fs.rmSync(sockPath, { force: true });
        } catch {
          // ignore stale socket cleanup errors
        }
        try {
          const unixSrv = http.createServer((req, res) => {
            void this.handleHttpRequest(req, res);
          });
          await new Promise<void>((resolve, reject) => {
            unixSrv.once("error", reject);
            unixSrv.listen(sockPath, () => {
              unixSrv.removeListener("error", reject);
              resolve();
            });
          });
          try {
            fs.chmodSync(sockPath, 0o600);
          } catch {
            // ignore chmod errors
          }
          this.unixServer = unixSrv;
          this.unixSocketPath = sockPath;
        } catch {
          this.unixServer = null;
          this.unixSocketPath = null;
        }
      }
    }

    if (this.agentCliByRoute.has("browser")) {
      this.syncLocalBrowserCliConfig();
    }
    if (this.agentCliByRoute.has("preview")) {
      this.syncLocalAgentCliConfig("preview", "preview-cli.json");
    }

    return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
  }

  async stop(): Promise<void> {
    this.cleanupLocalBrowserCliConfig();
    for (const routeName of Array.from(this.localAgentCliStates.keys())) {
      this.cleanupLocalAgentCliConfig(routeName);
    }
    if (this.unixServer) {
      const us = this.unixServer;
      const sp = this.unixSocketPath;
      this.unixServer = null;
      this.unixSocketPath = null;
      await new Promise<void>((resolve) => {
        us.close(() => resolve());
        us.closeIdleConnections?.();
        us.closeAllConnections?.();
      });
      if (sp) {
        try {
          fs.rmSync(sp, { force: true });
        } catch {
          // ignore
        }
      }
    }
    for (const sse of this.sseClients) {
      try {
        sse.end();
      } catch {}
    }
    this.sseClients.clear();
    if (this.server) {
      const s = this.server;
      this.server = null;
      this.boundPort = null;
      await new Promise<void>((resolve) => {
        s.close(() => resolve());
        s.closeIdleConnections?.();
        s.closeAllConnections?.();
      });
    }
  }

  getPort(): number | null {
    return this.boundPort;
  }

  issueToken(params: Omit<ScopedMcpTokenRecord, "token" | "createdAt">): string {
    const token = crypto.randomBytes(24).toString("hex");
    this.tokens.set(token, {
      ...params,
      token,
      createdAt: Date.now(),
    });
    return token;
  }

  updateTokenAllowedProjects(
    token: string,
    allowedProjectIds: Set<string> | null,
  ): void {
    this.updateTokenGlobalContext(token, { allowedProjectIds });
  }

  updateTokenGlobalContext(
    token: string,
    ctx: {
      allowedProjectIds?: Set<string> | null;
      authorUserId?: string | null;
      canManageProjects?: boolean;
    },
  ): void {
    const rec = this.tokens.get(token);
    if (!rec) return;
    if (ctx.allowedProjectIds !== undefined) {
      rec.allowedProjectIds = ctx.allowedProjectIds;
    }
    if (ctx.authorUserId !== undefined) {
      rec.authorUserId = ctx.authorUserId;
    }
    if (ctx.canManageProjects !== undefined) {
      rec.canManageProjects = ctx.canManageProjects;
    }
  }

  grantTokenProjectAccess(token: string, projectId: string): void {
    const rec = this.tokens.get(token);
    if (!rec || !projectId) return;
    if (rec.allowedProjectIds instanceof Set) {
      rec.allowedProjectIds.add(projectId);
    }
  }

  revokeToken(token: string): void {
    this.tokens.delete(token);
    this.toolsListedTokens.delete(token);
    const waiters = this.toolsListedWaiters.get(token);
    if (waiters) {
      this.toolsListedWaiters.delete(token);
      for (const resolve of waiters) resolve(false);
    }
  }

  waitForToolsListed(token: string, timeoutMs = 1500): Promise<boolean> {
    if (this.toolsListedTokens.has(token)) {
      return Promise.resolve(true);
    }
    if (!this.tokens.has(token)) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        const list = this.toolsListedWaiters.get(token);
        if (list) {
          const next = list.filter((fn) => fn !== done);
          if (next.length > 0) this.toolsListedWaiters.set(token, next);
          else this.toolsListedWaiters.delete(token);
        }
        done(false);
      }, timeoutMs);
      timer.unref?.();

      const existing = this.toolsListedWaiters.get(token) ?? [];
      existing.push(done);
      this.toolsListedWaiters.set(token, existing);
    });
  }

  getHttpMcpUrl(token: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/mcp/${token}`;
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const reqUrl = (req.url ?? "").split("?")[0] ?? "";
    const agentMatch = /^\/agent\/([a-z0-9._-]+)\/rpc$/.exec(reqUrl);
    if (agentMatch) {
      await this.handleAgentCliRpcRequest(
        req,
        res,
        decodeURIComponent(agentMatch[1]!),
      );
      return;
    }
    const pluginMatch = /^\/mcp\/plugins\/([a-z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(
      reqUrl,
    );
    if (pluginMatch) {
      await this.handlePluginMcpRequest(
        req,
        res,
        decodeURIComponent(pluginMatch[1]!),
        pluginMatch[2]!,
      );
      return;
    }
    const match = /^\/mcp\/([a-zA-Z0-9._-]+)$/.exec(reqUrl);
    if (!match) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const tokenRecord = this.tokens.get(match[1]!);
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized or revoked MCP session token" }));
      return;
    }

    if (req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      this.sseClients.add(res);
      req.on("close", () => {
        this.sseClients.delete(res);
      });
      return;
    }

    if (req.method === "DELETE") {
      this.revokeToken(tokenRecord.token);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      return;
    }

    if (Array.isArray(parsed)) {
      const responses = (
        await Promise.all(parsed.map((item) => this.handleJsonRpcMessage(item, tokenRecord)))
      ).filter((r) => r !== null);
      if (responses.length === 0) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(responses));
      return;
    }

    const reply = await this.handleJsonRpcMessage(parsed, tokenRecord);
    if (reply === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply));
  }

  private async handleAgentCliRpcRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    routeName: string,
  ): Promise<void> {
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is allowed" },
        }),
      );
      return;
    }
    const authHeader = String(req.headers.authorization ?? "").trim();
    const routeHeaderName = `x-gs-${routeName.toLowerCase()}-token`;
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : String(
          req.headers[routeHeaderName] ?? req.headers["x-gs-browser-token"] ?? "",
        ).trim();
    const tokenRecord = bearerToken ? this.tokens.get(bearerToken) : undefined;
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "UNAUTHORIZED", message: "Missing, invalid, or revoked agent session token" },
        }),
      );
      return;
    }
    const provider = this.agentCliByRoute.get(routeName);
    if (!provider) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "AGENT_CLI_PROVIDER_NOT_FOUND", message: `Agent CLI provider '${routeName}' not found` },
        }),
      );
      return;
    }
    if (!this.isAgentCliAllowedForRole(provider, tokenRecord.role)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: "FORBIDDEN_ROLE",
            message: `Role '${tokenRecord.role}' is not allowed to invoke '${provider.commandName}'`,
          },
        }),
      );
      return;
    }
    if (!provider.isPluginActive()) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: "PLUGIN_DISABLED",
            message: `Plugin '${provider.pluginId}' is not installed or is disabled`,
          },
        }),
      );
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(bodyText) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("Body must be a JSON object");
      }
      parsed = raw as Record<string, unknown>;
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "INVALID_JSON", message: "Invalid JSON request body" },
        }),
      );
      return;
    }

    const caller: StudioPluginAgentCallerContext = {
      role: tokenRecord.role,
      projectId: tokenRecord.projectId,
      ...(tokenRecord.ticketId ? { ticketId: tokenRecord.ticketId } : {}),
      ...(tokenRecord.assignmentId ? { assignmentId: tokenRecord.assignmentId } : {}),
      ...(tokenRecord.allowedWorkspaceRoot !== undefined
        ? { allowedWorkspaceRoot: tokenRecord.allowedWorkspaceRoot }
        : {}),
      ...(tokenRecord.isLocalCli ? { isLocalCli: true } : {}),
      tokenKey: crypto.createHash("sha256").update(bearerToken).digest("hex").slice(0, 12),
    };

    try {
      const result = await provider.handleAgentRpc(parsed, caller);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      if (err instanceof ServiceError) {
        res.writeHead(err.statusCode, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: err.code, message: err.message, status: err.statusCode },
          }),
        );
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "AGENT_RPC_ERROR", message, status: 500 },
        }),
      );
    }
  }

  private async handlePluginMcpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pluginId: string,
    token: string,
  ): Promise<void> {
    const tokenRecord = this.tokens.get(token);
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized or revoked MCP session token" }));
      return;
    }
    const provider = this.pluginMcpProviders.get(pluginId);
    if (!provider) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "PLUGIN_MCP_NOT_FOUND",
          message: `Plugin MCP provider '${pluginId}' not found`,
        }),
      );
      return;
    }
    // 严格隔离：总控（coordinator / global_coordinator）永远禁止调用插件工具
    if (!this.isPluginMcpAllowedForRole(provider, tokenRecord.role)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "FORBIDDEN_ROLE",
          message: `Role '${tokenRecord.role}' is not allowed to invoke plugin '${pluginId}' MCP tools`,
        }),
      );
      return;
    }
    if (!provider.isEnabled()) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "PLUGIN_DISABLED",
          message: `Plugin '${pluginId}' or its MCP mounting is disabled`,
        }),
      );
      return;
    }

    if (req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      this.sseClients.add(res);
      req.on("close", () => {
        this.sseClients.delete(res);
      });
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      return;
    }

    try {
      const caller: StudioPluginMcpCallerContext = {
        role: tokenRecord.role,
        projectId: tokenRecord.projectId,
        ...(tokenRecord.ticketId ? { ticketId: tokenRecord.ticketId } : {}),
        ...(tokenRecord.assignmentId ? { assignmentId: tokenRecord.assignmentId } : {}),
        tokenKey: crypto.createHash("sha256").update(token).digest("hex").slice(0, 12),
      };
      const result = await provider.handleRpc(
        (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>,
        caller,
      );
      if (result === null) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: (parsed as { id?: unknown })?.id ?? null,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : String(err),
          },
        }),
      );
    }
  }

  private async handleJsonRpcMessage(
    msg: unknown,
    session: ScopedMcpTokenRecord,
  ): Promise<Record<string, unknown> | null> {
    if (!msg || typeof msg !== "object") {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request" },
      };
    }

    const req = msg as {
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const hasId = req.id !== undefined && req.id !== null;
    const method = req.method ?? "";

    if (!method) {
      return hasId
        ? { jsonrpc: "2.0", id: req.id, error: { code: -32600, message: "Missing method" } }
        : null;
    }

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: {
            name: `gamestudio-${session.role}-mcp`,
            version: "3.0.0",
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: req.id, result: {} };
    }

    if (method === "tools/list") {
      this.toolsListedTokens.add(session.token);
      const waiters = this.toolsListedWaiters.get(session.token);
      if (waiters) {
        this.toolsListedWaiters.delete(session.token);
        for (const resolve of waiters) resolve(true);
      }
      const tools =
        session.role === "worker"
          ? this.buildWorkerToolsForSession(session)
          : session.role === "bot"
            ? BOT_TOOLS.filter((t) =>
                getAllowedGsorgToolNames(session.readScopeTier ?? "R0").includes(t.name),
              )
            : TOOLS_BY_ROLE[session.role];
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { tools },
      };
    }

    if (method === "tools/call") {
      const toolName = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      if (!TOOL_NAMES_BY_ROLE[session.role].has(toolName)) {
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: {
            code: -32601,
            message: `Tool '${toolName}' is not permitted for role '${session.role}'`,
          },
        };
      }

      try {
        const result = await this.executeTool(session, toolName, args);
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result) }],
          },
        };
      } catch (err) {
        const message =
          err instanceof z.ZodError
            ? `Invalid arguments for '${toolName}': ${err.issues
                .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
                .join("; ")}`
            : err instanceof Error
              ? err.message
              : String(err);
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: {
            code: -32003,
            message,
          },
        };
      }
    }

    // Crucial: any unknown method (such as `server/discover` from `agy acp`) receives -32601
    if (!hasId) return null;
    return {
      jsonrpc: "2.0",
      id: req.id,
      error: { code: -32601, message: `Method '${method}' not found` },
    };
  }

  private buildWorkerToolsForSession(
    session: ScopedMcpTokenRecord,
  ): McpToolDefinition[] {
    const ticket = session.ticketId
      ? this.deps.engine.getTicket(session.ticketId)
      : undefined;
    if (!ticket) {
      return WORKER_TOOLS;
    }
    const resolved = resolveTaskReportType({
      taskType: ticket.taskType,
      roleLabel: ticket.roleLabel,
      title: ticket.title,
      mandate: ticket.mandate,
    });
    const spec = getTaskReportTypeSpec(resolved.reportType);
    const dynamicTaskReportSchema = buildTaskReportMcpJsonSchema(
      `本工单推荐报告类型：${spec.id}（${spec.label}）。${spec.workerGuidance}`,
    );
    return WORKER_TOOLS.map((tool) => {
      if (tool.name !== "worker_report" && tool.name !== "worker_request_merge") {
        return tool;
      }
      const props = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
      return {
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...props,
            taskReport: dynamicTaskReportSchema,
          },
        },
      };
    });
  }

  private assertProjectAllowed(
    session: ScopedMcpTokenRecord,
    projectId: string,
  ): void {
    if (
      session.allowedProjectIds !== undefined &&
      session.allowedProjectIds !== null &&
      !session.allowedProjectIds.has(projectId)
    ) {
      throw new Error(`Access denied for project '${projectId}'`);
    }
  }

  private assertLiveWorkerTicket(session: ScopedMcpTokenRecord): string {
    const ticketId = session.ticketId;
    if (!ticketId) {
      throw new Error(`Session role '${session.role}' missing bound ticketId`);
    }
    const ticket = this.deps.engine.getTicket(ticketId);
    if (!ticket) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    if (
      ticket.endedAt != null ||
      ticket.status === "merged" ||
      ticket.status === "stopped"
    ) {
      throw new Error(`Ticket '${ticketId}' has ended; write tools are revoked`);
    }
    return ticketId;
  }

  private async executeTool(
    session: ScopedMcpTokenRecord,
    toolName: string,
    rawArgs: Record<string, unknown>,
  ): Promise<unknown> {
    if (session.role === "bot") {
      if (!this.botToolHandler) {
        throw new Error("Bot gsorg tool handler is not configured");
      }
      return this.botToolHandler(session, toolName, rawArgs);
    }
    switch (toolName) {
      case "coord_list_tickets": {
        const tickets = this.deps.engine.listTickets(session.projectId);
        const mergeQueue = this.deps.mergeQueue.listProjectQueue(session.projectId);
        return { tickets, mergeQueue };
      }

      case "coord_route": {
        const parsed = CoordRouteArgsSchema.parse(normalizeCoordRouteArgs(rawArgs));
        const trimmedReply = parsed.replyText?.trim() ?? "";
        if (trimmedReply) {
          const replyAudit = auditCoordinatorBoundary({
            channel: "coord_reply",
            text: trimmedReply,
          });
          if (!replyAudit.allowed) {
            throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
          }
        }
        const mergeRequiredCaps = (
          caps?: ReadonlyArray<ModelCapabilityId>,
          tags?: ReadonlyArray<ModelCapabilityId>,
        ): ModelCapabilityId[] | undefined => {
          const merged = Array.from(new Set([...(caps ?? []), ...(tags ?? [])]));
          return merged.length > 0 ? merged : undefined;
        };
        const results: Array<{
          kind: RouteDecisionItem["kind"];
          triggerId: string;
          accepted: boolean;
          ticketId?: string;
          reason?: string;
          refusedReason?: string;
        }> = new Array(parsed.decisions.length);
        const validDecisions: RouteDecisionItem[] = [];
        const validIndices: number[] = [];
        for (let i = 0; i < parsed.decisions.length; i++) {
          const d = parsed.decisions[i]!;
          if (d.kind === "accept") {
            const check = this.callbacks.onValidateDispatchTargetAndTags?.({
              providerId: d.providerId,
              modelId: d.modelId,
              requiredTags: d.requiredTags,
              requiredCapabilities: d.requiredCapabilities,
            });
            if (check && !check.ok) {
              results[i] = {
                kind: "accept",
                triggerId: d.triggerId,
                accepted: false,
                refusedReason: `${check.code}: ${check.message}`,
              };
              continue;
            }
            const mergedCaps = mergeRequiredCaps(d.requiredCapabilities, d.requiredTags);
            const { requiredTags: _tags, ...rest } = d;
            validDecisions.push({
              ...rest,
              ...(mergedCaps ? { requiredCapabilities: mergedCaps } : {}),
            } as RouteDecisionItem);
            validIndices.push(i);
          } else {
            validDecisions.push(d as RouteDecisionItem);
            validIndices.push(i);
          }
        }
        if (validDecisions.length > 0) {
          const batchResults = this.deps.engine.routeBatch(
            session.projectId,
            validDecisions,
            trimmedReply ? { replyText: trimmedReply } : undefined,
          );
          for (let j = 0; j < validIndices.length; j++) {
            results[validIndices[j]!] = batchResults[j]!;
          }
        }
        const acceptedDecisions = validDecisions.filter(
          (_, j) => results[validIndices[j]!]?.accepted,
        );
        if (acceptedDecisions.length > 0) {
          this.callbacks.onCoordRoute?.({
            projectId: session.projectId,
            decisions: acceptedDecisions,
          });
          if (trimmedReply) {
            await this.callbacks.onCoordReply?.({
              projectId: session.projectId,
              text: trimmedReply,
            });
          }
          return {
            results,
            ...(trimmedReply
              ? {
                  replied: true,
                  nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
                }
              : {}),
          };
        }
        return {
          results,
          allRejected: true,
          ...(trimmedReply
            ? {
                replied: false,
                nextStep:
                  "所有路由决策均被拒绝，未向制作人发送 replyText。请根据 refusedReason 修正参数后重试，或改用 coord_reply / coord_ask_user。",
              }
            : {}),
        };
      }

      case "coord_note": {
        const parsed = CoordNoteArgsSchema.parse(rawArgs);
        const noteAudit = auditCoordinatorBoundary({
          channel: "coord_note",
          text: parsed.text,
        });
        if (!noteAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(noteAudit));
        }
        const input = this.deps.engine.addNote(parsed.ticketId, parsed.text);
        return { ok: true, inputId: input.id };
      }

      case "coord_ask_user": {
        const parsed = CoordAskUserArgsSchema.parse(rawArgs);
        const askText = [parsed.question, ...(parsed.options ?? [])].join("\n");
        const askAudit = auditCoordinatorBoundary({
          channel: "coord_ask_user",
          text: askText,
        });
        if (!askAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(askAudit));
        }
        const out = await this.callbacks.onCoordAskUser?.({
          projectId: session.projectId,
          question: parsed.question,
          options: parsed.options ?? [],
        });
        return {
          ok: true,
          ...(out ?? {}),
          nextStep: "确认卡已发送给制作人，请立即结束本轮等待回复",
        };
      }

      case "coord_request_status": {
        const parsed = CoordRequestStatusArgsSchema.parse(rawArgs);
        const ticket = this.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== session.projectId) {
          throw new Error(`Ticket '${parsed.ticketId}' not found`);
        }
        const res = await this.callbacks.onCoordRequestStatus?.({
          projectId: session.projectId,
          ticketId: parsed.ticketId,
        });
        return res ?? { asked: false, detail: `Ticket status is '${ticket.status}'` };
      }

      case "coord_reply": {
        const parsed = CoordReplyArgsSchema.parse(rawArgs);
        const replyAudit = auditCoordinatorBoundary({
          channel: "coord_reply",
          text: parsed.text,
        });
        if (!replyAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
        }
        await this.callbacks.onCoordReply?.({
          projectId: session.projectId,
          text: parsed.text,
        });
        return {
          ok: true,
          nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
        };
      }

      case "global_coord_list_projects": {
        const projects =
          this.callbacks.onGlobalCoordListProjects?.({
            allowedProjectIds: session.allowedProjectIds ?? null,
          }) ?? [];
        return { projects };
      }

      case "global_coord_list_tickets": {
        const parsed = GlobalCoordListTicketsArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["projectId", "status"]),
        );
        if (parsed.projectId) {
          this.assertProjectAllowed(session, parsed.projectId);
        }
        const all = this.deps.engine.listAllTickets({
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        const filtered = all.filter((t) => {
          if (parsed.projectId && t.projectId !== parsed.projectId) return false;
          if (parsed.status && t.status !== parsed.status) return false;
          return true;
        });
        const isTerminal = (s: string) =>
          s === "merged" || s === "failed" || s === "stopped";
        const active = filtered.filter((t) => !isTerminal(t.status));
        const recentCompletedByProject = new Map<string, typeof filtered>();
        for (const t of filtered) {
          if (!isTerminal(t.status)) continue;
          const bucket = recentCompletedByProject.get(t.projectId) ?? [];
          if (bucket.length < 3) {
            bucket.push(t);
            recentCompletedByProject.set(t.projectId, bucket);
          }
        }
        return {
          activeTickets: active.slice(0, 40).map((t) => ({
            id: t.id,
            projectId: t.projectId,
            title: t.title,
            roleLabel: t.roleLabel,
            status: t.status,
            originScope: t.originScope ?? "project",
            updatedAt: t.updatedAt,
          })),
          recentCompletedTickets: Array.from(
            recentCompletedByProject.values(),
          )
            .flat()
            .map((t) => ({
              id: t.id,
              projectId: t.projectId,
              title: t.title,
              status: t.status,
              endedAt: t.endedAt,
            })),
        };
      }

      case "global_coord_get_project_digest": {
        const parsed = GlobalCoordGetProjectDigestArgsSchema.parse(rawArgs);
        this.assertProjectAllowed(session, parsed.projectId);
        if (!this.callbacks.onGlobalCoordGetProjectDigest) {
          throw new Error("Project digest callback is not configured");
        }
        return this.callbacks.onGlobalCoordGetProjectDigest({
          projectId: parsed.projectId,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      }

      case "global_coord_get_ticket_report": {
        const parsed = GlobalCoordGetTicketReportArgsSchema.parse(rawArgs);
        this.assertProjectAllowed(session, parsed.projectId);
        if (!this.callbacks.onGlobalCoordGetTicketReport) {
          throw new Error("Global ticket report callback is not configured");
        }
        return this.callbacks.onGlobalCoordGetTicketReport(parsed);
      }

      case "global_coord_get_studio_health": {
        if (!this.callbacks.onGlobalCoordGetStudioHealth) {
          throw new Error("Studio health callback is not configured");
        }
        return this.callbacks.onGlobalCoordGetStudioHealth({
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      }

      case "global_coord_list_capabilities": {
        const parsed = GlobalCoordListCapabilitiesArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["projectId", "category"]),
        );
        if (parsed.projectId) {
          this.assertProjectAllowed(session, parsed.projectId);
        }
        if (!this.callbacks.onGlobalCoordListCapabilities) {
          throw new Error("Capabilities list callback is not configured");
        }
        return this.callbacks.onGlobalCoordListCapabilities({
          ...parsed,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      }

      case "global_coord_read_history": {
        const parsed = GlobalCoordReadHistoryArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, [
            "beforeMessageId",
            "query",
            "role",
          ]),
        );
        if (!this.callbacks.onGlobalCoordReadHistory) {
          throw new Error("Global history reader callback is not configured");
        }
        return this.callbacks.onGlobalCoordReadHistory({
          ...parsed,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      }

      case "global_coord_create_project": {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to create projects");
        }
        const parsed = GlobalCoordCreateProjectArgsSchema.parse(
          normalizeGlobalCoordCreateProjectArgs(rawArgs),
        );
        const triggerTexts = parsed.triggerId
          ? this.callbacks.onGlobalCoordReadProducerContext?.(parsed.triggerId) ?? []
          : [];
        const recentProducerTexts =
          this.callbacks.onGlobalCoordReadRecentProducerContext?.(
            parsed.triggerId,
            session.allowedProjectIds ?? null,
          ) ?? [];
        const producerTexts = Array.from(
          new Set(
            [...triggerTexts, ...recentProducerTexts]
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        );
        const ideaAudit = auditCoordinatorBoundary({
          channel: "global_coord_route_mandate",
          text: parsed.idea,
          producerTexts,
        });
        if (!ideaAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(ideaAudit));
        }
        if (!this.callbacks.onGlobalCoordCreateProject) {
          throw new Error("Global project creation callback is not configured");
        }
        const created = await this.callbacks.onGlobalCoordCreateProject({
          ...parsed,
          authorUserId: session.authorUserId ?? null,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        if (created.created && created.projectId) {
          this.grantTokenProjectAccess(session.token, created.projectId);
        }
        return created;
      }

      case "global_coord_update_project_status": {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to update project status");
        }
        const parsed = GlobalCoordUpdateProjectStatusArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["reason"]),
        );
        this.assertProjectAllowed(session, parsed.projectId);
        if (!this.callbacks.onGlobalCoordUpdateProjectStatus) {
          throw new Error("Global project status callback is not configured");
        }
        return this.callbacks.onGlobalCoordUpdateProjectStatus(parsed);
      }

      case "global_coord_route": {
        const parsed = GlobalCoordRouteArgsSchema.parse(
          normalizeGlobalCoordRouteArgs(rawArgs),
        );
        const trimmedReply = parsed.replyText?.trim() ?? "";
        if (trimmedReply) {
          const replyAudit = auditCoordinatorBoundary({
            channel: "global_coord_reply",
            text: trimmedReply,
          });
          if (!replyAudit.allowed) {
            throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
          }
        }

        const results: GlobalRouteDecisionResult[] = new Array(parsed.decisions.length);
        const groupIndicesByProject = new Map<string, number[]>();
        for (let i = 0; i < parsed.decisions.length; i++) {
          const item = parsed.decisions[i]!;
          if (item.kind === "ignore") {
            const [res] = this.deps.engine.routeBatch(
              item.projectId ?? "__studio_global__",
              [{ kind: "ignore", triggerId: item.triggerId, reason: item.reason }],
              { originScope: "studio_global", originGlobalMessageId: item.triggerId },
            );
            results[i] = { ...(res!), ...(item.projectId ? { projectId: item.projectId } : {}) };
            continue;
          }
          const targetProjectId = item.projectId;
          if (
            session.allowedProjectIds !== undefined &&
            session.allowedProjectIds !== null &&
            !session.allowedProjectIds.has(targetProjectId)
          ) {
            results[i] = {
              kind: item.kind,
              triggerId: item.triggerId,
              projectId: targetProjectId,
              accepted: false,
              refusedReason: `Access denied for project '${targetProjectId}'`,
            };
            continue;
          }
          if (
            this.callbacks.onGlobalCoordProjectExists &&
            !this.callbacks.onGlobalCoordProjectExists(targetProjectId)
          ) {
            results[i] = {
              kind: item.kind,
              triggerId: item.triggerId,
              projectId: targetProjectId,
              accepted: false,
              refusedReason: `Project '${targetProjectId}' not found`,
            };
            continue;
          }
          if (item.kind === "accept") {
            const check = this.callbacks.onValidateDispatchTargetAndTags?.({
              providerId: item.providerId,
              modelId: item.modelId,
              requiredTags: item.requiredTags,
              requiredCapabilities: item.requiredCapabilities,
            });
            if (check && !check.ok) {
              results[i] = {
                kind: "accept",
                triggerId: item.triggerId,
                projectId: targetProjectId,
                accepted: false,
                refusedReason: `${check.code}: ${check.message}`,
              };
              continue;
            }
          }
          const bucket = groupIndicesByProject.get(targetProjectId) ?? [];
          bucket.push(i);
          groupIndicesByProject.set(targetProjectId, bucket);
        }

        // 按项目分组执行以支持同项目同批 localKey + dependsOnKeys DAG 解析
        for (const [targetProjectId, indices] of groupIndicesByProject.entries()) {
          const singleDecisions: RouteDecisionItem[] = [];
          const mergedUtterances: ProducerUtterance[] = [];
          const seenUtterKey = new Set<string>();
          for (const idx of indices) {
            const item = parsed.decisions[idx]!;
            if (item.kind === "ignore") continue;
            const producerUtterances: ProducerUtterance[] = this.callbacks
              .onGlobalCoordReadProducerUtterances
              ? this.callbacks.onGlobalCoordReadProducerUtterances(item.triggerId)
              : (
                  this.callbacks.onGlobalCoordReadProducerContext?.(
                    item.triggerId,
                  ) ?? []
                )
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((text) => ({
                    triggerId: item.triggerId,
                    source: "user_message" as const,
                    text,
                  }));
            for (const u of producerUtterances) {
              const uk = `${u.triggerId}::${u.source}::${u.text}`;
              if (!seenUtterKey.has(uk)) {
                seenUtterKey.add(uk);
                mergedUtterances.push(u);
              }
            }
            const singleDecision: RouteDecisionItem =
              item.kind === "accept"
                ? {
                    kind: "accept",
                    triggerId: item.triggerId,
                    title: item.title,
                    mandate: item.mandate,
                    roleLabel: item.roleLabel,
                    taskType: item.taskType,
                    activity: item.activity,
                    difficulty: item.difficulty,
                    requiredCapabilities: (() => {
                      const merged = Array.from(
                        new Set([
                          ...(item.requiredCapabilities ?? []),
                          ...(item.requiredTags ?? []),
                        ]),
                      );
                      return merged.length > 0 ? merged : undefined;
                    })(),
                    workspaceMode: item.workspaceMode,
                    localKey: item.localKey,
                    dependsOn: item.dependsOn,
                    dependsOnKeys: item.dependsOnKeys,
                    dependencySpec: item.dependencySpec,
                    providerId: item.providerId,
                    modelId: item.modelId,
                    priorityHuman: item.priorityHuman,
                  }
                : item.kind === "update_deps"
                  ? {
                      kind: "update_deps",
                      triggerId: item.triggerId,
                      ticketId: item.ticketId,
                      addDependsOn: item.addDependsOn,
                      removeDependsOn: item.removeDependsOn,
                      detachBarrier: item.detachBarrier,
                      barrier: item.barrier,
                      barrierScope: item.barrierScope,
                      condition: item.condition,
                      onFailure: item.onFailure,
                      reason: item.reason,
                    }
                  : item.kind === "attach"
                    ? {
                        kind: "attach",
                        triggerId: item.triggerId,
                        ticketId: item.ticketId,
                        note: item.note,
                      }
                    : {
                        kind: "stop",
                        triggerId: item.triggerId,
                        ticketId: item.ticketId,
                        reason: item.reason,
                      };
            singleDecisions.push(singleDecision);
          }

          const batchResults = this.deps.engine.routeBatch(
            targetProjectId,
            singleDecisions,
            {
              originScope: "studio_global",
              originGlobalMessageId: singleDecisions[0]?.triggerId ?? null,
              producerTexts: mergedUtterances.map((u) => u.text),
              producerUtterances: mergedUtterances,
              ...(trimmedReply ? { replyText: trimmedReply } : {}),
            },
          );
          for (let j = 0; j < indices.length; j++) {
            results[indices[j]!] = {
              ...(batchResults[j]!),
              projectId: targetProjectId,
            };
          }
        }

        const acceptedDecisions = parsed.decisions.filter(
          (_, idx) => results[idx]?.accepted,
        );
        if (acceptedDecisions.length > 0) {
          this.callbacks.onGlobalCoordRoute?.({
            decisions: parsed.decisions,
            results,
            ...(trimmedReply ? { replyText: trimmedReply } : {}),
          });
          return {
            results,
            ...(trimmedReply
              ? {
                  replied: true,
                  nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
                }
              : {}),
          };
        }
        return {
          results,
          allRejected: true,
          ...(trimmedReply
            ? {
                replied: false,
                nextStep:
                  "所有路由决策均被拒绝，未向制作人发送 replyText。请检查 refusedReason 修正参数（如先调用 global_coord_create_project 新建项目，或用 global_coord_ask_user 确认目标项目）后重试，或改用 global_coord_reply。",
              }
            : {}),
        };
      }

      case "global_coord_note": {
        const parsed = GlobalCoordNoteArgsSchema.parse(rawArgs);
        this.assertProjectAllowed(session, parsed.projectId);
        const ticket = this.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        const noteAudit = auditCoordinatorBoundary({
          channel: "global_coord_note",
          text: parsed.text,
        });
        if (!noteAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(noteAudit));
        }
        const input = this.deps.engine.addNote(parsed.ticketId, parsed.text);
        return { ok: true, inputId: input.id };
      }

      case "global_coord_retry_ticket": {
        const parsed = GlobalCoordRetryTicketArgsSchema.parse(rawArgs);
        this.assertProjectAllowed(session, parsed.projectId);
        const ticket = this.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        if (!this.callbacks.onGlobalCoordRetryTicket) {
          throw new Error("Global retry ticket callback is not configured");
        }
        return this.callbacks.onGlobalCoordRetryTicket(parsed);
      }

      case "global_coord_request_status": {
        const parsed = GlobalCoordRequestStatusArgsSchema.parse(rawArgs);
        this.assertProjectAllowed(session, parsed.projectId);
        const ticket = this.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        if (!this.callbacks.onGlobalCoordRequestStatus) {
          throw new Error("Global request status callback is not configured");
        }
        return this.callbacks.onGlobalCoordRequestStatus(parsed);
      }

      case "global_coord_ask_user": {
        const parsed = GlobalCoordAskUserArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["kind"]),
        );
        const askText = [parsed.question, ...(parsed.options ?? [])].join("\n");
        const askAudit = auditCoordinatorBoundary({
          channel: "global_coord_ask_user",
          text: askText,
        });
        if (!askAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(askAudit));
        }
        const out = await this.callbacks.onGlobalCoordAskUser?.({
          question: parsed.question,
          options: parsed.options ?? [],
          kind: parsed.kind,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        return {
          ok: true,
          ...(out ?? {}),
          nextStep: "确认卡已发送给制作人，请立即结束本轮等待回复",
        };
      }

      case "global_coord_reply": {
        const parsed = GlobalCoordReplyArgsSchema.parse(rawArgs);
        const replyAudit = auditCoordinatorBoundary({
          channel: "global_coord_reply",
          text: parsed.text,
        });
        if (!replyAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
        }
        await this.callbacks.onGlobalCoordReply?.({
          text: parsed.text,
        });
        return {
          ok: true,
          nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
        };
      }

      case "worker_read_context": {
        const ticketId = session.ticketId;
        if (!ticketId) throw new Error("Missing ticketId");
        const parsed = WorkerReadContextArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const ticket = this.deps.engine.getTicket(ticketId);
        if (!ticket) throw new Error(`Ticket '${ticketId}' not found`);
        const allInputs = this.deps.engine.listInputs(ticketId);
        const offset = parsed.offset ?? 0;
        const limit = parsed.limit ?? 20;
        const inputs = allInputs.slice(offset, offset + limit);
        const outputLanguage =
          this.deps.getOutputLanguage?.() ?? DEFAULT_OUTPUT_LANGUAGE;
        return {
          ticket: {
            id: ticket.id,
            title: ticket.title,
            mandate: ticket.mandate,
            producerVerbatim: ticket.producerVerbatim ?? null,
            coordinatorSummary: ticket.coordinatorSummary ?? null,
            mandateFidelity: ticket.mandateFidelity ?? null,
            roleLabel: ticket.roleLabel,
            status: ticket.status,
            workspaceMode: ticket.workspaceMode,
            worktreePath: ticket.worktreePath,
            branchName: ticket.branchName,
            targetBranch: ticket.targetBranch,
          },
          inputs,
          totalInputs: allInputs.length,
          outputLanguage,
          outputLanguageInstruction: buildOutputLanguageReminder(outputLanguage),
        };
      }

      case "worker_check_inputs": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const pending = this.deps.engine.listPendingInputs(ticketId);
        if (pending.length > 0) {
          this.deps.engine.markInputsDelivered(
            ticketId,
            pending.map((i) => i.id),
          );
          this.callbacks.onWorkerInputsRead?.({
            projectId: session.projectId,
            ticketId,
            triggerIds: pending.map((i) => i.triggerId),
          });
        }
        const outputLanguage =
          this.deps.getOutputLanguage?.() ?? DEFAULT_OUTPUT_LANGUAGE;
        return {
          inputs: pending.map((i) => ({
            id: i.id,
            triggerId: i.triggerId,
            kind: i.kind,
            fromHuman: i.fromHuman,
            text: i.text,
            createdAt: i.createdAt,
          })),
          outputLanguage,
          outputLanguageInstruction: buildOutputLanguageReminder(outputLanguage),
        };
      }

      case "worker_report": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = parseWorkerReportArgs(rawArgs);
        if (parsed.state === "ready") {
          const blockedByPending = this.consumePendingInputsGuard(ticketId);
          if (blockedByPending) return blockedByPending;
        }
        const updated = this.deps.engine.workerReport(ticketId, {
          state: parsed.state,
          summary: parsed.summary,
          humanAction: parsed.humanAction,
          deliverables: parsed.deliverables,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        this.callbacks.onWorkerReport?.({
          projectId: session.projectId,
          ticketId,
          state: parsed.state,
          summary: parsed.summary,
          humanAction: parsed.humanAction,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        return { ok: true, ticketStatus: updated.status };
      }

      case "worker_handback": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = WorkerHandbackArgsSchema.parse(rawArgs);
        const res = this.deps.engine.workerHandback(
          ticketId,
          parsed.triggerId,
          parsed.reason,
        );
        this.callbacks.onWorkerHandback?.({
          projectId: session.projectId,
          ticketId,
          triggerId: parsed.triggerId,
          reason: parsed.reason,
        });
        return res;
      }

      case "worker_request_merge": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = parseWorkerRequestMergeArgs(rawArgs);
        const blockedByPending = this.consumePendingInputsGuard(ticketId);
        if (blockedByPending) return blockedByPending;
        const prevTicket = this.deps.engine.getTicket(ticketId);
        const wasAlreadyMergeHandoff =
          prevTicket?.status === "ready_to_merge" ||
          prevTicket?.status === "merging" ||
          prevTicket?.status === "merge_blocked";
        const updated = this.deps.engine.workerReport(ticketId, {
          state: "ready",
          summary: parsed.summary,
          verificationEvidence: parsed.verificationEvidence,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        if (updated.status === "ready_to_merge" && !wasAlreadyMergeHandoff) {
          this.deps.mergeQueue.enqueueMerge(ticketId);
        }
        if (!wasAlreadyMergeHandoff) {
          this.callbacks.onWorkerRequestMerge?.({
            projectId: session.projectId,
            ticketId,
            summary: parsed.summary,
            verificationEvidence: parsed.verificationEvidence,
            ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
          });
        }
        return { ok: true, ticketStatus: updated.status };
      }

      case "integrator_report_resolved": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = IntegratorResolvedArgsSchema.parse(rawArgs);
        this.callbacks.onIntegratorResolved?.({
          projectId: session.projectId,
          ticketId,
          summary: parsed.summary,
          ...(parsed.conflictCategory ? { conflictCategory: parsed.conflictCategory } : {}),
        });
        return { ok: true };
      }

      case "integrator_escalate": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = IntegratorEscalateArgsSchema.parse(rawArgs);
        this.callbacks.onIntegratorEscalate?.({
          projectId: session.projectId,
          ticketId,
          reason: parsed.reason,
          ...(parsed.conflictType ? { conflictType: parsed.conflictType } : {}),
          ...(parsed.functionalConflictPoints
            ? { functionalConflictPoints: parsed.functionalConflictPoints }
            : {}),
          ...(parsed.attemptedSteps ? { attemptedSteps: parsed.attemptedSteps } : {}),
          ...(parsed.recommendedAction
            ? { recommendedAction: parsed.recommendedAction }
            : {}),
        });
        return { ok: true };
      }

      case "worker_read_session": {
        const ticketId = session.ticketId;
        if (!ticketId) {
          throw new Error(`Session role '${session.role}' missing bound ticketId`);
        }
        const parsed = WorkerReadSessionArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        if (!this.deps.streamStore) {
          return { entries: [], hasMore: false, nextAfterSeq: 0, totalCount: 0 };
        }
        return this.deps.streamStore.readSessionWindow(ticketId, {
          afterSeq: parsed.afterSeq,
          limit: parsed.limit,
          scope: parsed.scope,
        });
      }

      case "worker_search_session": {
        const ticketId = session.ticketId;
        if (!ticketId) {
          throw new Error(`Session role '${session.role}' missing bound ticketId`);
        }
        const parsed = WorkerSearchSessionArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        if (!this.deps.streamStore) {
          return { hits: [] };
        }
        const hits = this.deps.streamStore.searchSessionEntries(ticketId, {
          query: parsed.query,
          scope: parsed.scope,
          limit: parsed.limit,
        });
        return { hits };
      }

      case "worker_consult_peer": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = WorkerConsultPeerArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = this.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        if (!this.callbacks.onWorkerConsultPeer) {
          throw new Error("Cross-CLI consultation is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        return this.callbacks.onWorkerConsultPeer({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
      }

      case "worker_request_review": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = WorkerRequestReviewArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = this.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        if (!this.callbacks.onWorkerRequestReview) {
          throw new Error("Cross-CLI blind review is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        return this.callbacks.onWorkerRequestReview({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
      }

      case "worker_delegate_stage": {
        const ticketId = this.assertLiveWorkerTicket(session);
        const parsed = WorkerDelegateStageArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = this.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        const blockedByPending = this.consumePendingInputsGuard(ticketId);
        if (blockedByPending) return blockedByPending;
        if (!this.callbacks.onWorkerDelegateStage) {
          throw new Error("Cross-CLI stage delegation is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        const out = await this.callbacks.onWorkerDelegateStage({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
        return {
          ok: true,
          delegated: true,
          message:
            "已安全交棒给下一阶段专业执行器，请立即结束本轮输出且不要再继续修改工作区文件。",
          ...out,
        };
      }

      case "explorer_update_plan": {
        const parsed = ExplorerUpdatePlanArgsSchema.parse(rawArgs);
        if (!this.callbacks.onExplorerUpdatePlan) {
          throw new Error("Explorer plan handler is not configured");
        }
        return this.callbacks.onExplorerUpdatePlan({
          projectId: session.projectId,
          ...parsed,
        });
      }

      case "explorer_ask_user": {
        const parsed = ExplorerAskUserArgsSchema.parse(rawArgs);
        if (!this.callbacks.onExplorerAskUser) {
          throw new Error("Explorer ask_user handler is not configured");
        }
        const out = await this.callbacks.onExplorerAskUser({
          projectId: session.projectId,
          planId: parsed.planId,
          question: parsed.question,
          options: parsed.options ?? [],
        });
        return { ok: true, ...out };
      }

      case "explorer_reply": {
        const parsed = ExplorerReplyArgsSchema.parse(rawArgs);
        if (!this.callbacks.onExplorerReply) {
          throw new Error("Explorer reply handler is not configured");
        }
        await this.callbacks.onExplorerReply({
          projectId: session.projectId,
          text: parsed.text,
        });
        return { ok: true };
      }

      default:
        throw new Error(`Unknown MCP tool '${toolName}'`);
    }
  }

  private consumePendingInputsGuard(ticketId: string) {
    const pending = this.deps.engine.listPendingInputs(ticketId);
    if (pending.length === 0) return null;
    this.deps.engine.markInputsDelivered(
      ticketId,
      pending.map((i) => i.id),
    );
    return {
      ok: false,
      reason: "PENDING_INPUTS_REQUIRE_HANDLING",
      message:
        "结单前发现新的追单/补充说明（已随本响应下发并标记已读）。请先处理或评估这些追加输入，完成后再次调用结单工具。",
      pendingInputs: pending.map((i) => ({
        id: i.id,
        triggerId: i.triggerId,
        kind: i.kind,
        fromHuman: i.fromHuman,
        text: i.text,
      })),
    };
  }
}
