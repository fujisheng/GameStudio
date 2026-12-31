import { z } from "zod";
import {
  DependencyBarrierModeSchema,
  DependencyBarrierScopeSchema,
  DependencyConditionSchema,
  DependencyFailurePolicySchema,
  DispatchActivityIdSchema,
  ExploreOpenQuestionSchema,
  ExploreTodoTaskSchema,
  FileAccessModeSchema,
  FullCheckoutReasonCodeSchema,
  GlobalCoordCreateProjectArgsSchema,
  GlobalCoordGetTicketReportArgsSchema,
  GlobalCoordListCapabilitiesArgsSchema,
  GlobalCoordReadHistoryArgsSchema,
  GlobalCoordRequestStatusArgsSchema,
  GlobalCoordRetryTicketArgsSchema,
  GlobalCoordUpdateProjectStatusArgsSchema,
  GlobalRouteDecisionItemSchema,
  LegacyWorkspaceModeSchema,
  ModelCapabilityIdSchema,
  SchedulingTaskTypeSchema,
  TaskDifficultySchema,
  TaskReportPayloadSchema,
  TicketDependencySpecSchema,
  WorkspaceModeV2Schema,
  mapLegacyWorkspaceMode,
  mapWorkspaceModeV2ToLegacy,
  parseTaskReportPayloadLenient,
  type GlobalCoordCreateProjectArgs,
  type GlobalRouteDecisionItem,
  type TaskReportPayload,
} from "@gamestudio/protocol";

export const WorkspaceModeArgSchema = z.union([
  WorkspaceModeV2Schema,
  LegacyWorkspaceModeSchema,
]);

export const WorkspaceListRepoTreeArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  prefix: z.string().trim().max(400).optional(),
  maxDepth: z.number().int().min(1).max(20).optional(),
  includeMeta: z.boolean().optional(),
  limit: z.number().int().min(1).max(1000).optional(),
});

export const WorkspaceReadRepoFileArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  path: z.string().trim().min(1).max(500),
  startLine: z.number().int().min(1).optional(),
  endLine: z.number().int().min(1).optional(),
});

export const WorkspaceSearchRepoArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  query: z.string().trim().min(1).max(300),
  pathPrefix: z.string().trim().max(400).optional(),
  caseSensitive: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const WorkspaceGitInfoArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
});

export const WorkspaceExpandPathsArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  paths: z.array(z.string().trim().min(1).max(400)).min(1).max(64),
  includeMeta: z.boolean().optional(),
  resolveAsmdef: z.boolean().optional(),
  pullLfs: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});

export const WorkspaceRequestUpgradeArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  targetMode: WorkspaceModeV2Schema,
  reason: z.string().trim().min(1).max(1000),
  targetPaths: z.array(z.string().trim().min(1).max(400)).max(64).optional(),
  fullCheckoutReason: FullCheckoutReasonCodeSchema.optional(),
});

export const CoordRouteItemSchema = z.discriminatedUnion("kind", [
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
    workspaceMode: WorkspaceModeArgSchema.optional(),
    accessMode: FileAccessModeSchema.optional(),
    targetPaths: z.array(z.string().trim().min(1).max(400)).max(64).optional(),
    fullCheckoutReason: FullCheckoutReasonCodeSchema.optional(),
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

export const CoordRouteArgsSchema = z.object({
  decisions: z.array(CoordRouteItemSchema).min(1).max(20),
  replyText: z.string().max(4000).optional(),
});

export const CoordNoteArgsSchema = z.object({
  ticketId: z.string().min(1),
  text: z.string().min(1),
});

export const CoordAskUserArgsSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).max(8).optional(),
});

export const CoordRequestStatusArgsSchema = z.object({
  ticketId: z.string().min(1),
});

export const CoordReplyArgsSchema = z.object({
  text: z.string().min(1),
});

export const GlobalCoordListTicketsArgsSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  status: z.string().trim().min(1).optional(),
});

export const GlobalCoordGetProjectDigestArgsSchema = z.object({
  projectId: z.string().trim().min(1),
});

export const GlobalRouteDecisionItemV2Schema = z.union([
  GlobalRouteDecisionItemSchema,
  z.object({
    kind: z.literal("accept"),
    triggerId: z.string().min(1),
    projectId: z.string().min(1),
    title: z.string().min(1).max(200),
    mandate: z.string().min(1),
    roleLabel: z.string().optional(),
    taskType: SchedulingTaskTypeSchema.optional(),
    activity: DispatchActivityIdSchema.optional(),
    difficulty: TaskDifficultySchema.optional(),
    requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
    requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
    workspaceMode: WorkspaceModeArgSchema.optional(),
    accessMode: FileAccessModeSchema.optional(),
    targetPaths: z.array(z.string().trim().min(1).max(400)).max(64).optional(),
    fullCheckoutReason: FullCheckoutReasonCodeSchema.optional(),
    localKey: z.string().trim().min(1).max(80).optional(),
    dependsOn: z.array(z.string()).optional(),
    dependsOnKeys: z.array(z.string()).optional(),
    dependencySpec: TicketDependencySpecSchema.partial().optional(),
    providerId: z.string().optional(),
    modelId: z.string().nullable().optional(),
    priorityHuman: z.boolean().optional(),
  }),
]);

export const GlobalCoordRouteV2ArgsSchema = z.object({
  decisions: z.array(GlobalRouteDecisionItemV2Schema).min(1).max(20),
  replyText: z.string().max(4000).optional(),
});

export const GlobalCoordRouteArgsSchema = z.object({
  decisions: z.array(GlobalRouteDecisionItemSchema).min(1).max(20),
  replyText: z.string().max(4000).optional(),
});

export const GlobalCoordNoteArgsSchema = z.object({
  projectId: z.string().trim().min(1),
  ticketId: z.string().trim().min(1),
  text: z.string().min(1),
});

export const GlobalCoordAskUserArgsSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).max(12).optional(),
  kind: z.enum(["project_disambiguation", "clarification"]).optional(),
});

export const GlobalCoordReplyArgsSchema = z.object({
  text: z.string().min(1),
});

export const WorkerReportArgsSchema = z.object({
  state: z.enum(["progress", "ready", "blocked", "failed", "dropped"]),
  summary: z.string().min(1),
  humanAction: z.string().nullable().optional(),
  deliverables: z.array(z.string()).optional(),
  taskReport: TaskReportPayloadSchema.optional(),
});

export const WorkerHandbackArgsSchema = z.object({
  triggerId: z.string().min(1),
  reason: z.string().min(1).max(500),
});

export const WorkerRequestMergeArgsSchema = z.object({
  summary: z.string().min(1),
  verificationEvidence: z.string().optional(),
  taskReport: TaskReportPayloadSchema.optional(),
});

export function stripNullOptionalProps(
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

export function stripNullAndBlankOptionalProps(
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

export function normalizeGlobalCoordEngineType(raw: unknown): string | undefined {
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

export function normalizeGlobalCoordGenre(raw: unknown): string | undefined {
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

export function normalizeGlobalCoordCreateProjectArgs(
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

export function normalizeCoordRouteArgs(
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

export function normalizeGlobalCoordRouteArgs(
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned = stripNullAndBlankOptionalProps(rawArgs, ["replyText"]);
  if (Array.isArray(cleaned.decisions)) {
    cleaned.decisions = cleaned.decisions.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return item;
      }
      const itemCleaned = stripNullAndBlankOptionalProps(item as Record<string, unknown>, [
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
      // Preserve V2 requested mode while projecting workspaceMode to legacy enum for untouched handlers-global-coord.ts
      if (typeof itemCleaned.workspaceMode === "string") {
        const mappedV2 = mapLegacyWorkspaceMode(itemCleaned.workspaceMode);
        if (mappedV2) {
          itemCleaned.requestedWorkspaceMode = mappedV2;
          itemCleaned.workspaceMode = mapWorkspaceModeV2ToLegacy(mappedV2);
        }
      }
      return itemCleaned;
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

export function normalizeHumanActionArg(raw: unknown): string | null | undefined {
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

export function normalizeDeliverablesArg(raw: unknown): string[] | undefined {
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

export function normalizeOptionalTaskReportArg(raw: unknown): TaskReportPayload | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string" && !raw.trim()) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 0) {
    return undefined;
  }
  return parseTaskReportPayloadLenient(raw);
}

export function extractFallbackSummary(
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

export function parseWorkerReportArgs(rawArgs: Record<string, unknown>) {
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

export function parseWorkerRequestMergeArgs(rawArgs: Record<string, unknown>) {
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
    throw new Error(
      "worker_request_merge requires a non-empty 'summary'. Optional 'taskReport' subfields: decisions[].{title, decision}, technicalChoices[].{topic, chosen, rationale}, architecture.modules[].{name, responsibility}.",
    );
  }
  try {
    return WorkerRequestMergeArgsSchema.parse({
      summary,
      ...(verificationEvidence ? { verificationEvidence } : {}),
      ...(taskReport ? { taskReport } : {}),
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      const detail = err.issues
        .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
        .join("; ");
      throw new Error(
        `worker_request_merge invalid parameters (${detail}). Required subfields: summary; taskReport.decisions[].{title, decision}; taskReport.technicalChoices[].{topic, chosen, rationale}; taskReport.architecture.modules[].{name, responsibility}.`,
      );
    }
    throw err;
  }
}

export const WorkerReadContextArgsSchema = z.object({
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export const WorkerReadSessionArgsSchema = z.object({
  afterSeq: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(60).optional(),
  scope: z.enum(["conversation", "tools", "all"]).optional(),
});

export const WorkerSearchSessionArgsSchema = z.object({
  query: z.string().trim().min(1).max(200),
  scope: z.enum(["conversation", "tools", "all"]).optional(),
  limit: z.number().int().min(1).max(40).optional(),
});

export const WorkerConsultPeerArgsSchema = z.object({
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

export const WorkerRequestReviewArgsSchema = z.object({
  summary: z.string().trim().max(2000).optional(),
  focusAreas: z.array(z.string().trim().min(1)).max(8).optional(),
  targetProviderId: z.string().trim().max(120).optional(),
  targetModelId: z.string().trim().max(200).optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
  visualReview: z.boolean().optional(),
  screenshotPaths: z.array(z.string().trim().min(1).max(400)).max(6).optional(),
});

export const WorkerDelegateStageArgsSchema = z.object({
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

export const FunctionalConflictPointArgsSchema = z.object({
  featureArea: z.string().trim().min(1).max(200),
  incomingBehavior: z.string().trim().min(1).max(800),
  mainlineBehavior: z.string().trim().min(1).max(800),
  tradeOff: z.string().trim().max(600).optional(),
});

export const IntegratorResolvedArgsSchema = z.object({
  summary: z.string().min(1),
  conflictCategory: z.enum(["non_functional", "gate_failure"]).optional(),
});

export const IntegratorEscalateArgsSchema = z.object({
  reason: z.string().min(1),
  conflictType: z
    .enum(["functional_conflict", "needs_escalation", "technical_unresolved"])
    .optional(),
  functionalConflictPoints: z.array(FunctionalConflictPointArgsSchema).max(12).optional(),
  attemptedSteps: z.string().trim().max(2000).optional(),
  recommendedAction: z.string().trim().max(1000).optional(),
});

export const ExplorerUpdatePlanArgsSchema = z.object({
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

export const ExplorerAskUserArgsSchema = z.object({
  planId: z.string().trim().min(1).optional(),
  question: z.string().trim().min(1).max(4000),
  options: z.array(z.string().trim().min(1).max(240)).max(6).optional(),
});

export const ExplorerReplyArgsSchema = z.object({
  text: z.string().trim().min(1).max(8000),
});
