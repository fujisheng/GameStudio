import { z } from "zod";

/** 结构化任务报告来源：Worker 结构化提交 / 人工修订 / 存量任务自动合成 */
export const TaskReportSourceSchema = z.enum([
  "structured",
  "manual",
  "synthesized",
]);
export type TaskReportSource = z.infer<typeof TaskReportSourceSchema>;

/** 任务决策归属方 */
export const TaskReportDecisionOwnerSchema = z.enum([
  "producer",
  "worker",
  "constraint",
  "team",
]);
export type TaskReportDecisionOwner = z.infer<
  typeof TaskReportDecisionOwnerSchema
>;

/** 单条任务关键决策 */
export const TaskReportDecisionItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  decision: z.string().trim().min(1).max(2000),
  rationale: z.string().trim().max(2000).optional().default(""),
  alternatives: z
    .array(z.string().trim().min(1).max(400))
    .max(12)
    .optional()
    .default([]),
  owner: TaskReportDecisionOwnerSchema.optional().default("worker"),
});
export type TaskReportDecisionItem = z.infer<
  typeof TaskReportDecisionItemSchema
>;

/** 单条技术方案选型与选型理由 */
export const TaskReportTechnicalChoiceSchema = z.object({
  topic: z.string().trim().min(1).max(200),
  chosen: z.string().trim().min(1).max(1000),
  alternatives: z
    .array(z.string().trim().min(1).max(400))
    .max(12)
    .optional()
    .default([]),
  rationale: z.string().trim().min(1).max(2000),
  tradeoffs: z.string().trim().max(1000).optional(),
});
export type TaskReportTechnicalChoice = z.infer<
  typeof TaskReportTechnicalChoiceSchema
>;

/** 架构模块职责条目 */
export const TaskReportArchitectureModuleSchema = z.object({
  name: z.string().trim().min(1).max(160),
  responsibility: z.string().trim().min(1).max(600),
  paths: z
    .array(z.string().trim().min(1).max(300))
    .max(20)
    .optional()
    .default([]),
});
export type TaskReportArchitectureModule = z.infer<
  typeof TaskReportArchitectureModuleSchema
>;

/** 整体架构设计区块 */
export const TaskReportArchitectureSchema = z.object({
  overview: z.string().trim().max(4000).optional().default(""),
  modules: z
    .array(TaskReportArchitectureModuleSchema)
    .max(30)
    .optional()
    .default([]),
  dataFlow: z.string().trim().max(3000).optional().default(""),
  boundaries: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  diagramMermaid: z.string().trim().max(6000).optional(),
});
export type TaskReportArchitecture = z.infer<
  typeof TaskReportArchitectureSchema
>;

/** 最终实施方案区块 */
export const TaskReportImplementationSchema = z.object({
  approach: z.string().trim().max(4000).optional().default(""),
  steps: z
    .array(z.string().trim().min(1).max(500))
    .max(30)
    .optional()
    .default([]),
  changedFiles: z
    .array(z.string().trim().min(1).max(300))
    .max(100)
    .optional()
    .default([]),
});
export type TaskReportImplementation = z.infer<
  typeof TaskReportImplementationSchema
>;

/** 最终达成效果与验收证据区块 */
export const TaskReportOutcomeSchema = z.object({
  achieved: z.string().trim().max(4000).optional().default(""),
  metrics: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  verification: z.string().trim().max(4000).optional().default(""),
  risksOrFollowups: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
});
export type TaskReportOutcome = z.infer<typeof TaskReportOutcomeSchema>;

/** Worker MCP / API 提交的五维结构化任务报告负载 */
export const TaskReportPayloadSchema = z.object({
  executiveSummary: z.string().trim().max(4000).optional().default(""),
  decisions: z
    .array(TaskReportDecisionItemSchema)
    .max(40)
    .optional()
    .default([]),
  technicalChoices: z
    .array(TaskReportTechnicalChoiceSchema)
    .max(40)
    .optional()
    .default([]),
  architecture: TaskReportArchitectureSchema.optional().default({
    overview: "",
    modules: [],
    dataFlow: "",
    boundaries: [],
  }),
  implementation: TaskReportImplementationSchema.optional().default({
    approach: "",
    steps: [],
    changedFiles: [],
  }),
  outcome: TaskReportOutcomeSchema.optional().default({
    achieved: "",
    metrics: [],
    verification: "",
    risksOrFollowups: [],
  }),
  processArtifactPaths: z
    .array(z.string().trim().min(1).max(300))
    .max(60)
    .optional()
    .default([]),
  wikiDocsUpdated: z
    .array(z.string().trim().min(1).max(300))
    .max(40)
    .optional()
    .default([]),
});
export type TaskReportPayload = z.infer<typeof TaskReportPayloadSchema>;

/** PUT /api/projects/:projectId/task-reports/:taskId 请求体 */
export const UpsertTaskReportSchema = TaskReportPayloadSchema.extend({
  title: z.string().trim().min(1).max(200).optional(),
});
export type UpsertTaskReportInput = z.infer<typeof UpsertTaskReportSchema>;

/** GET /api/projects/:projectId/task-reports 查询参数 */
export const ListTaskReportsQuerySchema = z.object({
  status: z.enum(["all", "done", "active", "attention"]).optional(),
  source: z.union([TaskReportSourceSchema, z.literal("all")]).optional(),
  role: z.string().trim().max(80).optional(),
  q: z.string().trim().max(200).optional(),
});
export type ListTaskReportsQuery = z.infer<typeof ListTaskReportsQuerySchema>;

export type TaskReportSectionKey =
  | "decisions"
  | "implementation"
  | "technicalChoices"
  | "outcome"
  | "architecture";

export interface TaskReportCompleteness {
  score: number;
  total: 5;
  missingSections: TaskReportSectionKey[];
}

/** 计算结构化任务报告在五大核心维度（决策 / 实施 / 技术选型 / 达成效果 / 架构设计）的完整度 */
export function computeTaskReportCompleteness(
  payload: Pick<
    TaskReportPayload,
    | "decisions"
    | "implementation"
    | "technicalChoices"
    | "outcome"
    | "architecture"
  >,
): TaskReportCompleteness {
  const missingSections: TaskReportSectionKey[] = [];

  const hasDecisions = (payload.decisions?.length ?? 0) > 0;
  if (!hasDecisions) missingSections.push("decisions");

  const impl = payload.implementation;
  const hasImplementation = Boolean(
    impl &&
      (impl.approach.trim().length > 0 ||
        impl.steps.length > 0 ||
        impl.changedFiles.length > 0),
  );
  if (!hasImplementation) missingSections.push("implementation");

  const hasTechChoices = (payload.technicalChoices?.length ?? 0) > 0;
  if (!hasTechChoices) missingSections.push("technicalChoices");

  const arch = payload.architecture;
  const hasArchitecture = Boolean(
    arch &&
      (arch.overview.trim().length > 0 ||
        arch.modules.length > 0 ||
        arch.dataFlow.trim().length > 0 ||
        arch.boundaries.length > 0),
  );
  if (!hasArchitecture) missingSections.push("architecture");

  const outcome = payload.outcome;
  const hasOutcome = Boolean(
    outcome &&
      (outcome.achieved.trim().length > 0 ||
        outcome.metrics.length > 0 ||
        outcome.verification.trim().length > 0),
  );
  if (!hasOutcome) missingSections.push("outcome");

  return {
    score: 5 - missingSections.length,
    total: 5,
    missingSections,
  };
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

function clampStringList(value: unknown, maxItemLen: number, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    const clamped = clampString(item, maxItemLen);
    if (clamped.length > 0) {
      out.push(clamped);
    }
  }
  return out;
}

const VALID_DECISION_OWNERS = new Set<TaskReportDecisionOwner>([
  "producer",
  "worker",
  "constraint",
  "team",
]);

/**
 * 宽容解析任务报告负载（用于读取历史持久化记录与自动合成记录）：
 * 对超长字符串执行安全截断、对超限数组执行裁剪，避免单条历史数据超长导致整个任务报告列表报错归零。
 */
export function parseTaskReportPayloadLenient(raw: unknown): TaskReportPayload {
  const fast = TaskReportPayloadSchema.safeParse(raw);
  if (fast.success) {
    return fast.data;
  }

  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const decisions: TaskReportDecisionItem[] = [];
  if (Array.isArray(obj.decisions)) {
    for (const item of obj.decisions) {
      if (decisions.length >= 40) break;
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const title = clampString(rec.title, 200);
      const decision = clampString(rec.decision, 2000);
      if (!title || !decision) continue;
      const rawOwner =
        typeof rec.owner === "string" &&
        VALID_DECISION_OWNERS.has(rec.owner as TaskReportDecisionOwner)
          ? (rec.owner as TaskReportDecisionOwner)
          : "worker";
      decisions.push({
        title,
        decision,
        rationale: clampString(rec.rationale, 2000),
        alternatives: clampStringList(rec.alternatives, 400, 12),
        owner: rawOwner,
      });
    }
  }

  const technicalChoices: TaskReportTechnicalChoice[] = [];
  if (Array.isArray(obj.technicalChoices)) {
    for (const item of obj.technicalChoices) {
      if (technicalChoices.length >= 40) break;
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const topic = clampString(rec.topic, 200);
      const chosen = clampString(rec.chosen, 1000);
      const rationale = clampString(rec.rationale, 2000) || chosen;
      if (!topic || !chosen) continue;
      const tradeoffs = clampString(rec.tradeoffs, 1000);
      technicalChoices.push({
        topic,
        chosen,
        alternatives: clampStringList(rec.alternatives, 400, 12),
        rationale,
        ...(tradeoffs ? { tradeoffs } : {}),
      });
    }
  }

  const rawArch =
    obj.architecture &&
    typeof obj.architecture === "object" &&
    !Array.isArray(obj.architecture)
      ? (obj.architecture as Record<string, unknown>)
      : {};
  const modules: TaskReportArchitectureModule[] = [];
  if (Array.isArray(rawArch.modules)) {
    for (const item of rawArch.modules) {
      if (modules.length >= 30) break;
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const name = clampString(rec.name, 160);
      const responsibility = clampString(rec.responsibility, 600);
      if (!name || !responsibility) continue;
      modules.push({
        name,
        responsibility,
        paths: clampStringList(rec.paths, 300, 20),
      });
    }
  }
  const diagramMermaid = clampString(rawArch.diagramMermaid, 6000);

  const rawImpl =
    obj.implementation &&
    typeof obj.implementation === "object" &&
    !Array.isArray(obj.implementation)
      ? (obj.implementation as Record<string, unknown>)
      : {};

  const rawOutcome =
    obj.outcome && typeof obj.outcome === "object" && !Array.isArray(obj.outcome)
      ? (obj.outcome as Record<string, unknown>)
      : {};

  return TaskReportPayloadSchema.parse({
    executiveSummary: clampString(obj.executiveSummary, 4000),
    decisions,
    technicalChoices,
    architecture: {
      overview: clampString(rawArch.overview, 4000),
      modules,
      dataFlow: clampString(rawArch.dataFlow, 3000),
      boundaries: clampStringList(rawArch.boundaries, 400, 20),
      ...(diagramMermaid ? { diagramMermaid } : {}),
    },
    implementation: {
      approach: clampString(rawImpl.approach, 4000),
      steps: clampStringList(rawImpl.steps, 500, 30),
      changedFiles: clampStringList(rawImpl.changedFiles, 300, 100),
    },
    outcome: {
      achieved: clampString(rawOutcome.achieved, 4000),
      metrics: clampStringList(rawOutcome.metrics, 400, 20),
      verification: clampString(rawOutcome.verification, 4000),
      risksOrFollowups: clampStringList(rawOutcome.risksOrFollowups, 400, 20),
    },
    processArtifactPaths: clampStringList(obj.processArtifactPaths, 300, 60),
    wikiDocsUpdated: clampStringList(obj.wikiDocsUpdated, 300, 40),
  });
}

// ============ 任务报告改动文件 Git Diff 契约 ============

export const TASK_REPORT_DIFF_DEFAULT_PAGE_LINES = 250;
export const TASK_REPORT_DIFF_MAX_PAGE_LINES = 800;
export const TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD = 1500;
export const TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD = 512 * 1024;
export const TASK_REPORT_DIFF_HARD_BYTE_CAP = 5 * 1024 * 1024;

export const TaskReportDiffFileStatusSchema = z.enum([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "type_changed",
  "unchanged",
  "unavailable",
]);
export type TaskReportDiffFileStatus = z.infer<
  typeof TaskReportDiffFileStatusSchema
>;

export const TaskReportDiffSourceKindSchema = z.enum([
  "merge_commit",
  "worktree",
  "branch",
  "no_commit",
  "no_git_context",
  "commit_not_found",
  "not_git_repo",
  "git_error",
]);
export type TaskReportDiffSourceKind = z.infer<
  typeof TaskReportDiffSourceKindSchema
>;

export const TaskReportFileDiffStateSchema = z.enum([
  "ok",
  "binary",
  "too_large",
  "unchanged",
  "unavailable",
  "permission_denied",
  "error",
]);
export type TaskReportFileDiffState = z.infer<
  typeof TaskReportFileDiffStateSchema
>;

export const TaskReportDiffLineTypeSchema = z.enum([
  "context",
  "add",
  "delete",
  "meta",
]);
export type TaskReportDiffLineType = z.infer<
  typeof TaskReportDiffLineTypeSchema
>;

export const TaskReportDiffLineSchema = z.object({
  type: TaskReportDiffLineTypeSchema,
  oldLine: z.number().int().nullable(),
  newLine: z.number().int().nullable(),
  content: z.string(),
});
export type TaskReportDiffLine = z.infer<typeof TaskReportDiffLineSchema>;

export const TaskReportDiffHunkSchema = z.object({
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldCount: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newCount: z.number().int().nonnegative(),
  lines: z.array(TaskReportDiffLineSchema),
});
export type TaskReportDiffHunk = z.infer<typeof TaskReportDiffHunkSchema>;

export const TaskReportDiffFileSummarySchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).nullable().optional(),
  status: TaskReportDiffFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  isBinary: z.boolean(),
  isImage: z.boolean(),
  similarity: z.number().int().min(0).max(100).nullable().optional(),
  inReport: z.boolean(),
  inGit: z.boolean(),
});
export type TaskReportDiffFileSummary = z.infer<
  typeof TaskReportDiffFileSummarySchema
>;

export const TaskReportDiffFilesResponseSchema = z.object({
  taskId: z.string().min(1),
  projectId: z.string().min(1),
  sourceKind: TaskReportDiffSourceKindSchema,
  baseRef: z.string().nullable(),
  headRef: z.string().nullable(),
  branchName: z.string().nullable(),
  mergeCommitSha: z.string().nullable(),
  unavailableReason: z.string().nullable().optional(),
  totals: z.object({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
  files: z.array(TaskReportDiffFileSummarySchema),
});
export type TaskReportDiffFilesResponse = z.infer<
  typeof TaskReportDiffFilesResponseSchema
>;

export const TaskReportFileDiffResponseSchema = z.object({
  taskId: z.string().min(1),
  projectId: z.string().min(1),
  requestedPath: z.string().min(1),
  path: z.string().min(1),
  oldPath: z.string().min(1).nullable().optional(),
  status: TaskReportDiffFileStatusSchema,
  sourceKind: TaskReportDiffSourceKindSchema,
  state: TaskReportFileDiffStateSchema,
  message: z.string().nullable().optional(),
  baseRef: z.string().nullable(),
  headRef: z.string().nullable(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  similarity: z.number().int().min(0).max(100).nullable().optional(),
  isBinary: z.boolean(),
  isImage: z.boolean(),
  mimeType: z.string().nullable().optional(),
  oldSizeBytes: z.number().int().nonnegative().nullable().optional(),
  newSizeBytes: z.number().int().nonnegative().nullable().optional(),
  imagePreviewUrl: z.string().nullable().optional(),
  oldImagePreviewUrl: z.string().nullable().optional(),
  totalLines: z.number().int().nonnegative(),
  loadedStartLine: z.number().int().nonnegative(),
  loadedLineCount: z.number().int().nonnegative(),
  hasMoreLines: z.boolean(),
  truncatedBySize: z.boolean(),
  rawByteLength: z.number().int().nonnegative(),
  hunks: z.array(TaskReportDiffHunkSchema),
});
export type TaskReportFileDiffResponse = z.infer<
  typeof TaskReportFileDiffResponseSchema
>;

const CoercedBooleanFlagSchema = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") {
    const clean = val.trim().toLowerCase();
    if (clean === "1" || clean === "true") return true;
    if (clean === "0" || clean === "false" || clean === "") return false;
  }
  return val;
}, z.boolean());

export const GetTaskReportFileDiffQuerySchema = z.object({
  path: z.string().trim().min(1).max(600),
  oldPath: z.string().trim().min(1).max(600).optional(),
  contextLines: z.coerce.number().int().min(0).max(20).optional().default(3),
  offsetLines: z.coerce.number().int().min(0).optional().default(0),
  maxLines: z.coerce
    .number()
    .int()
    .min(50)
    .max(1000)
    .optional()
    .default(TASK_REPORT_DIFF_DEFAULT_PAGE_LINES),
  forceLarge: CoercedBooleanFlagSchema.optional().default(false),
});
export type GetTaskReportFileDiffQuery = z.infer<
  typeof GetTaskReportFileDiffQuerySchema
>;

export const GetTaskReportDiffRawQuerySchema = z.object({
  path: z.string().trim().min(1).max(600),
  side: z.enum(["new", "old"]).optional().default("new"),
  sessionToken: z.string().trim().min(1).optional(),
});
export type GetTaskReportDiffRawQuery = z.infer<
  typeof GetTaskReportDiffRawQuerySchema
>;
