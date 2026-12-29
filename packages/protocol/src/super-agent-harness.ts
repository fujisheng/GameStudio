import { z } from "zod";
import {
  PreMergeReviewModeSchema,
  SchedulingTaskTypeSchema,
  type ModelFallbackPolicy,
  type SchedulingTaskType,
} from "./scheduling-routing.js";
import {
  DispatchActivityIdSchema,
  ModelCapabilityIdSchema,
  TaskDifficultySchema,
} from "./capability-dispatch.js";

export const MAX_HOOK_CHAIN_DEPTH = 1;
export const MAX_TASTE_ITEMS_PER_SCOPE = 15;
export const MAX_DECISION_QUESTIONS = 3;

export const ChatInteractionModeSchema = z.enum(["auto", "explore"]);
export type ChatInteractionMode = z.infer<typeof ChatInteractionModeSchema>;

export const IntentLaneSchema = z.enum([
  "L1_fast",
  "L2_optimistic",
  "L3_tech_explore",
  "L3_visual_anchor",
]);
export type IntentLane = z.infer<typeof IntentLaneSchema>;

export const VerificationDomainSchema = z.enum([
  "objective",
  "subjective_visual",
  "subjective_ia",
]);
export type VerificationDomain = z.infer<typeof VerificationDomainSchema>;

export const TrustLevelSchema = z.enum([
  "confirm_every_step",
  "key_decisions",
  "full_auto",
]);
export type TrustLevel = z.infer<typeof TrustLevelSchema>;

export interface IntentClassificationResult {
  lane: IntentLane;
  verificationDomain: VerificationDomain;
  shouldEnterExplore: boolean;
  requiresVisualAnchorFirst: boolean;
  explicitBypass: boolean;
  reason: string;
  suggestedGoals: string[];
  suggestedNonGoals: string[];
  suggestedAssumptions: string[];
}

const EXPLICIT_BYPASS_RE =
  /直接干|直接派单|直接落地|让研发自己出|跳过探索|退出探索|取消探索|直接修|直接实现|just build it|skip explore/i;

const EXPLICIT_EXPLORE_RE =
  /先讨论|先聊方案|先探索|先出个设计稿|先画个草图|先给我一个设计稿|拆成任务清单|拆分为.*todo|explore first|plan first|先一起盘|先研究一下方案/i;

const VISUAL_ANCHOR_OVERHAUL_RE =
  /整体画风|整套画风|更换.*背景.*UI|重绘.*画风|画风.*设计稿|风格自定|换皮.*视觉|整体视觉重设计|全站重设计|重做.*画风|风格改成|主视觉重构/i;

const COMPLEX_TECH_OVERHAUL_RE =
  /重新梳理设计|信息架构重设计|架构重设计|重构整套|全新.*系统方案|插件市场.*沙盒|多模块重构|拆分成多个工单/i;

const OBJECTIVE_FAST_RE =
  /报错|堆栈|401|403|404|500|打.*包|构建.*apk|测试跨\s*cli|启动全栈接棒|手写.*单测|确认一下|查一下|查看.*状态|请优化关卡手感|错别字|文案微调|修复登录/i;

const SUBJECTIVE_VISUAL_HINT_RE =
  /画风|设计稿|草图|换皮|美学|视觉风格|配色|氛围|原画|图集|立绘/i;

const SUBJECTIVE_IA_HINT_RE =
  /信息架构|分类|设置中心|布局|首页|关卡选择|结算界面|导航|页面结构|工作流/i;

const MEDIUM_FEATURE_OR_GUARD_RE =
  /新增|增加|支持|筛选|排序|导出|不要破坏|不要删|保留|不能丢失|严禁|禁止|兼容|改造|调整.*布局|优化.*体验/i;

const CONTINUE_EXPLORE_HINT_RE =
  /继续探讨|按方案|第[0-9一二三]题|全按默认|拆成|任务清单|todo|调整方案|补充说明/i;

const NEGATED_WRITE_CLAUSE_RE =
  /(?:不要|严禁|禁止|别|无需|不需要|勿|切勿)\s*(?:修改|改动|更改|编辑|写|改写|重构|修复|开发|新增|删除|动)[^，,。.;；\n]{0,16}|只查不改|仅分析不改|仅调研|\b(?:do\s+not|don't|without|never)\s+(?:modify|edit|change|write|refactor|fix|touch|delete|create)\b[^.,;\n]{0,32}/gi;

const EXPLICIT_WRITE_INTENT_RE =
  /修改|改动|更改|编写|实现|重构|修复|开发|新增|添加|增加|删除|移除|重命名|移动|升级|安装|卸载|迁移|提交|合并|推送|发布|部署|打包|改造|重写|替换|调整代码|落盘|\b(?:fix|implement|refactor|edit|modify|write|create|add|remove|delete|rename|update|upgrade|install|migrate|commit|merge|push|deploy|build|patch|rewrite|change)\b/i;

const READ_ONLY_ANALYSIS_INTENT_RE =
  /总结|架构分析|梳理|解读|查看|分析|走读|调研|排查(?:[^，,。.;；\n]{0,16}原因|一下|问题|故障)|根因|定位问题|代码审查|审查|评审|设计方案|方案设计|项目结构|目录结构|问答|解释|说明|对比|盘点|阅读|检查|了解|介绍|是什么|怎么工作|如何运行|原理|现状|\b(?:summary|summarize|overview|architecture|explain|analyze|analyse|review|read[- ]?only|inspect|investigate|walkthrough|audit|describe|how\s+does|what\s+is|structure|research|compare)\b/i;

/**
 * Detects pure read-only analysis requests across CN/EN prompts while returning
 * `false` whenever explicit write/modification intent is present.
 */
export function isReadOnlyAnalysisRequest(
  text: string | null | undefined,
): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const withoutNegations = trimmed.replace(NEGATED_WRITE_CLAUSE_RE, " ");
  if (EXPLICIT_WRITE_INTENT_RE.test(withoutNegations)) {
    return false;
  }
  return READ_ONLY_ANALYSIS_INTENT_RE.test(withoutNegations);
}

function extractNonGoalHints(text: string): string[] {
  const hints: string[] = [];
  const clauses = text
    .split(/[。；;\n!！]/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    if (/(不要|严禁|禁止|保留|不能丢失|不能破坏|别改|维持)/i.test(clause)) {
      hints.push(clause.slice(0, 140));
    }
    if (hints.length >= 4) break;
  }
  return hints;
}

/**
 * Classifies a producer utterance across clarity/radius x verification domain
 * while honoring explicit explore toggle, bypass commands, and trustLevel.
 */
export function classifyIntentLane(input: {
  text: string;
  mode?: ChatInteractionMode | null;
  trustLevel?: TrustLevel | null;
  hasImages?: boolean;
  engineType?: string | null;
  hasActiveExplorePlan?: boolean;
}): IntentClassificationResult {
  const text = (input.text ?? "").trim();
  const mode: ChatInteractionMode = input.mode === "explore" ? "explore" : "auto";
  const trustLevel: TrustLevel = input.trustLevel ?? "key_decisions";
  const explicitBypass = EXPLICIT_BYPASS_RE.test(text);
  const extractedNonGoals = extractNonGoalHints(text);

  const isVisualSubjective =
    VISUAL_ANCHOR_OVERHAUL_RE.test(text) || SUBJECTIVE_VISUAL_HINT_RE.test(text);
  const isIaSubjective = SUBJECTIVE_IA_HINT_RE.test(text);
  const verificationDomain: VerificationDomain = isVisualSubjective
    ? "subjective_visual"
    : isIaSubjective
      ? "subjective_ia"
      : "objective";

  if (explicitBypass) {
    return {
      lane: "L1_fast",
      verificationDomain,
      shouldEnterExplore: false,
      requiresVisualAnchorFirst: false,
      explicitBypass: true,
      reason: "制作人明确要求跳过探索直接派单执行",
      suggestedGoals: text ? [text.slice(0, 200)] : [],
      suggestedNonGoals: extractedNonGoals,
      suggestedAssumptions: [],
    };
  }

  if (mode === "explore") {
    const visualFirst = VISUAL_ANCHOR_OVERHAUL_RE.test(text) || SUBJECTIVE_VISUAL_HINT_RE.test(text);
    return {
      lane: visualFirst ? "L3_visual_anchor" : "L3_tech_explore",
      verificationDomain: visualFirst ? "subjective_visual" : verificationDomain,
      shouldEnterExplore: true,
      requiresVisualAnchorFirst: visualFirst,
      explicitBypass: false,
      reason: "当前处于「探索」交互态，进入只读源码探索与方案共创",
      suggestedGoals: text ? [text.slice(0, 200)] : [],
      suggestedNonGoals: extractedNonGoals,
      suggestedAssumptions: ["探索期间仅只读核实源码与规范，不改任何工作区文件"],
    };
  }

  if (trustLevel !== "full_auto") {
    if (VISUAL_ANCHOR_OVERHAUL_RE.test(text)) {
      return {
        lane: "L3_visual_anchor",
        verificationDomain: "subjective_visual",
        shouldEnterExplore: true,
        requiresVisualAnchorFirst: true,
        explicitBypass: false,
        reason: "检测到全局画风/视觉重设计诉求，先出轻量概念/HTML 锚点锁死方向",
        suggestedGoals: [text.slice(0, 200)],
        suggestedNonGoals:
          extractedNonGoals.length > 0
            ? extractedNonGoals
            : ["确认视觉锚点前严禁批量改写工程代码或既有正常资产"],
        suggestedAssumptions: [
          "优先产出轻量生图设计稿或单文件 HTML 交互草图供拍板，再展开实现工单",
        ],
      };
    }

    if (EXPLICIT_EXPLORE_RE.test(text) || COMPLEX_TECH_OVERHAUL_RE.test(text)) {
      return {
        lane: "L3_tech_explore",
        verificationDomain,
        shouldEnterExplore: true,
        requiresVisualAnchorFirst: false,
        explicitBypass: false,
        reason: "检测到方案探讨或复杂系统重梳理诉求，先进入只读探索对齐后再决定是否拆单",
        suggestedGoals: [text.slice(0, 200)],
        suggestedNonGoals: extractedNonGoals,
        suggestedAssumptions: ["先只读核查仓库现况，最多提出 3 个带推荐默认的澄清问题"],
      };
    }

    if (input.hasActiveExplorePlan && CONTINUE_EXPLORE_HINT_RE.test(text)) {
      return {
        lane: isVisualSubjective ? "L3_visual_anchor" : "L3_tech_explore",
        verificationDomain,
        shouldEnterExplore: true,
        requiresVisualAnchorFirst: VISUAL_ANCHOR_OVERHAUL_RE.test(text),
        explicitBypass: false,
        reason: "延续当前活跃探索方案会话进行澄清与调整",
        suggestedGoals: [text.slice(0, 200)],
        suggestedNonGoals: extractedNonGoals,
        suggestedAssumptions: [],
      };
    }
  }

  if (OBJECTIVE_FAST_RE.test(text) && !MEDIUM_FEATURE_OR_GUARD_RE.test(text)) {
    return {
      lane: "L1_fast",
      verificationDomain: "objective",
      shouldEnterExplore: false,
      requiresVisualAnchorFirst: false,
      explicitBypass: false,
      reason: "清晰可客观验证的局部修复或指令，走 L1 直通快车道",
      suggestedGoals: text ? [text.slice(0, 200)] : [],
      suggestedNonGoals: extractedNonGoals,
      suggestedAssumptions: [],
    };
  }

  const isMediumAmbiguity =
    MEDIUM_FEATURE_OR_GUARD_RE.test(text) ||
    extractedNonGoals.length > 0 ||
    (isIaSubjective && text.length >= 20) ||
    (Boolean(input.hasImages) && text.length >= 16);

  if (isMediumAmbiguity) {
    return {
      lane: "L2_optimistic",
      verificationDomain,
      shouldEnterExplore: false,
      requiresVisualAnchorFirst: false,
      explicitBypass: false,
      reason: "包含明确功能意图与若干可逆分叉/保护边界，走 L2 乐观默认假设车道",
      suggestedGoals: text ? [text.slice(0, 200)] : [],
      suggestedNonGoals:
        extractedNonGoals.length > 0
          ? extractedNonGoals
          : ["保持相邻既有模块功能、布局与契约不被连带破坏"],
      suggestedAssumptions: [
        "沿用项目既有目录、设计令牌与测试基线推进，如有偏差可通过 Steer 随时微调",
      ],
    };
  }

  return {
    lane: "L1_fast",
    verificationDomain,
    shouldEnterExplore: false,
    requiresVisualAnchorFirst: false,
    explicitBypass: false,
    reason: "默认简洁直通派单（L1 快车道）",
    suggestedGoals: text ? [text.slice(0, 200)] : [],
    suggestedNonGoals: extractedNonGoals,
    suggestedAssumptions: [],
  };
}

export interface LaneExecutionPolicy {
  requireMergeApproval: boolean;
  shouldRunBlindReview: boolean;
  allowOptimisticLaunch: boolean;
  needsDispatchConfirmation: boolean;
}

/**
 * Resolves runtime merge approval and pre-merge blind review policy from
 * intent lane, trustLevel, taskType, and modelFallbackPolicy.
 */
export function resolveLaneExecutionPolicy(input: {
  lane?: IntentLane | null;
  trustLevel?: TrustLevel | null;
  taskType?: SchedulingTaskType | null;
  modelFallbackPolicy: Pick<
    ModelFallbackPolicy,
    "autoPreMergeReviewEnabled" | "preMergeReviewMode"
  >;
  mergeAutoL0: boolean;
}): LaneExecutionPolicy {
  const trustLevel: TrustLevel = input.trustLevel ?? "key_decisions";
  const lane: IntentLane = input.lane ?? "L1_fast";
  const taskType: SchedulingTaskType = input.taskType ?? "coding";

  const parsedMode = PreMergeReviewModeSchema.safeParse(
    input.modelFallbackPolicy.preMergeReviewMode,
  );
  const reviewMode = parsedMode.success
    ? parsedMode.data
    : input.modelFallbackPolicy.autoPreMergeReviewEnabled
      ? "all"
      : "off";

  let shouldRunBlindReview = false;
  if (reviewMode === "all") {
    shouldRunBlindReview = true;
  } else if (reviewMode === "graded") {
    if (taskType === "docs_ops" || taskType === "integration") {
      shouldRunBlindReview = false;
    } else if (
      taskType === "frontend_ui" ||
      taskType === "art_audio" ||
      lane === "L2_optimistic" ||
      lane === "L3_tech_explore" ||
      lane === "L3_visual_anchor"
    ) {
      shouldRunBlindReview = true;
    }
  }

  return {
    requireMergeApproval:
      trustLevel === "confirm_every_step" ? true : !input.mergeAutoL0,
    shouldRunBlindReview,
    allowOptimisticLaunch: trustLevel !== "confirm_every_step",
    needsDispatchConfirmation:
      trustLevel === "confirm_every_step" && lane !== "L1_fast",
  };
}

export const ExploreTodoTaskSchema = z.object({
  key: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(2000),
  roleLabel: z.string().trim().min(1).max(80).default("开发"),
  taskType: SchedulingTaskTypeSchema.default("coding"),
  activity: DispatchActivityIdSchema.optional(),
  difficulty: TaskDifficultySchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  executionGranularity: z.enum(["ticket", "substep"]).default("ticket"),
  targetFiles: z.array(z.string().trim().min(1).max(300)).max(40).default([]),
  dependsOnKeys: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
  verificationCommand: z.string().trim().max(500).optional(),
  selected: z.boolean().default(true),
});
export type ExploreTodoTask = z.infer<typeof ExploreTodoTaskSchema>;

export const ExplorePlanStatusSchema = z.enum([
  "exploring",
  "ready",
  "saved",
  "expanded",
  "archived",
  "failed",
]);
export type ExplorePlanStatus = z.infer<typeof ExplorePlanStatusSchema>;

export const ExploreOpenQuestionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  question: z.string().trim().min(1).max(1000),
  options: z.array(z.string().trim().min(1).max(240)).max(6).default([]),
  recommendedOption: z.string().trim().min(1).max(240).optional(),
  selectedOption: z.string().trim().max(400).nullable().optional(),
  resolved: z.boolean().default(false),
});
export type ExploreOpenQuestion = z.infer<typeof ExploreOpenQuestionSchema>;

export const ExplorePlanRevisionSchema = z.object({
  revision: z.number().int().min(1),
  summary: z.string().trim().min(1).max(800),
  addressedAnnotationIds: z.array(z.string().trim().min(1)).max(100).default([]),
  producerNote: z.string().trim().max(2000).optional(),
  createdAt: z.number().int(),
});
export type ExplorePlanRevision = z.infer<typeof ExplorePlanRevisionSchema>;

export const CreativeReportCardPayloadSchema = z.object({
  planId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  status: ExplorePlanStatusSchema,
  lane: IntentLaneSchema,
  revision: z.number().int().min(1).default(1),
  revising: z.boolean().default(false),
  summaryExcerpt: z.string().max(400).default(""),
  latestChangeSummary: z.string().max(400).default(""),
  openQuestionCount: z.number().int().nonnegative().default(0),
  openAnnotationCount: z.number().int().nonnegative().default(0),
  taskCount: z.number().int().nonnegative().default(0),
  expandedTicketIds: z.array(z.string()).default([]),
  updatedAt: z.number().int(),
});
export type CreativeReportCardPayload = z.infer<
  typeof CreativeReportCardPayloadSchema
>;

export const ExplorePlanSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  status: ExplorePlanStatusSchema.default("exploring"),
  lane: IntentLaneSchema.default("L3_tech_explore"),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(4000).default(""),
  proposalMd: z.string().max(40_000).default(""),
  openQuestions: z.array(ExploreOpenQuestionSchema).max(6).default([]),
  revision: z.number().int().min(1).default(1),
  revisions: z.array(ExplorePlanRevisionSchema).max(30).default([]),
  revising: z.boolean().default(false),
  latestExplorerNote: z.string().trim().max(2000).default(""),
  anchorMessageId: z.string().trim().min(1).nullable().optional(),
  expandedAt: z.number().int().nullable().optional(),
  goals: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  nonGoals: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  lockedDecisions: z.array(z.string().trim().min(1).max(400)).max(15).default([]),
  defaultAssumptions: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  visualAnchorRefs: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  previewHtmlPath: z.string().trim().max(400).nullable().optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(15).default([]),
  tasks: z.array(ExploreTodoTaskSchema).max(30).default([]),
  writeScopeWarnings: z.array(z.string()).default([]),
  expandedTicketIds: z.array(z.string()).default([]),
  failureReason: z.string().max(1000).nullable().optional(),
  failedAt: z.number().int().nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ExplorePlan = z.infer<typeof ExplorePlanSchema>;

/** 判断创意报告是否已定稿并转为执行工单（含历史脏状态兜底） */
export function isExplorePlanConverted(
  plan: Pick<ExplorePlan, "status" | "expandedTicketIds">,
): boolean {
  return plan.status === "expanded" || (plan.expandedTicketIds?.length ?? 0) > 0;
}

const REVISION_ANNOTATION_KIND_LABELS: Readonly<Record<string, string>> = {
  issue: "问题待改",
  suggestion: "优化建议",
  question: "疑问核实",
  followup: "延伸想法",
};

export interface CompileExplorePlanRevisionPromptInput {
  planTitle: string;
  currentRevision: number;
  annotations: ReadonlyArray<{
    id: string;
    kind: string;
    commentMd: string;
    anchor?: {
      sectionKey?: string | null;
      sectionLabel?: string | null;
      quoteText?: string | null;
    } | null;
  }>;
  questionAnswers?: ReadonlyArray<{
    questionId: string;
    question: string;
    answer: string;
  }>;
  producerNote?: string;
}

/**
 * 将创意报告上的划词批注、待拍板问题回答与补充说明编译为只读 Explorer 的原地修订指令。
 */
export function compileExplorePlanRevisionPrompt(
  input: CompileExplorePlanRevisionPromptInput,
): string {
  const lines: string[] = [
    `【创意报告批注修订轮次】请基于当前创意报告《${input.planTitle}》（当前版本：v${input.currentRevision}）原地修订并升级为 v${input.currentRevision + 1}。`,
    "请逐条回应并吸纳下方制作人批注与拍板回答，把更新后的完整方案写入 `explorer_update_plan`（含 `proposalMd`、`openQuestions`、`tasks`、`changeSummary` 与 `resolvedAnnotationIds`），不要在主总控对话流输出长篇回复。",
  ];

  if (input.annotations.length > 0) {
    lines.push("", `### 待吸纳的划词批注（共 ${input.annotations.length} 条）`);
    input.annotations.forEach((ann, index) => {
      const kindLabel = REVISION_ANNOTATION_KIND_LABELS[ann.kind] ?? ann.kind;
      const sectionPart = ann.anchor?.sectionLabel?.trim()
        ? ` · 定位区块：${ann.anchor.sectionLabel.trim()}`
        : ann.anchor?.sectionKey?.trim()
          ? ` · 定位区块：${ann.anchor.sectionKey.trim()}`
          : "";
      lines.push(`${index + 1}. [批注ID：${ann.id} · ${kindLabel}${sectionPart}]`);
      if (ann.anchor?.quoteText?.trim()) {
        lines.push(`   原文引用：「${ann.anchor.quoteText.trim()}」`);
      }
      lines.push(`   制作人批注：${ann.commentMd.trim()}`);
    });
  }

  if (input.questionAnswers && input.questionAnswers.length > 0) {
    lines.push("", "### 制作人对报告待确认问题的回答");
    input.questionAnswers.forEach((qa, idx) => {
      lines.push(`${idx + 1}. [${qa.questionId}] ${qa.question} -> 制作人选择：${qa.answer}`);
    });
  }

  if (input.producerNote?.trim()) {
    lines.push("", `### 制作人本轮补充说明\n${input.producerNote.trim()}`);
  }

  return lines.join("\n");
}

function normalizeTargetFile(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim()
    .toLowerCase();
}

function hasPathReachable(
  fromKey: string,
  targetKey: string,
  depsByKey: Map<string, string[]>,
  visited = new Set<string>(),
): boolean {
  if (fromKey === targetKey) return true;
  if (visited.has(fromKey)) return false;
  visited.add(fromKey);
  const deps = depsByKey.get(fromKey) ?? [];
  for (const dep of deps) {
    if (hasPathReachable(dep, targetKey, depsByKey, visited)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic safety audit for file-level Todo plans:
 * - Removes self-loops, unknown keys, and cyclic edges;
 * - Auto-serializes disjoint parallel tasks that touch overlapping targetFiles;
 * - Warns when multiple ticket-level tasks target the exact same single file.
 */
export function auditAndNormalizeExploreTodoPlan(plan: ExplorePlan): ExplorePlan {
  const validKeys = new Set(plan.tasks.map((t) => t.key));
  const indexByKey = new Map(plan.tasks.map((t, i) => [t.key, i]));
  const warnings = new Set<string>();

  const normalizedTasks: ExploreTodoTask[] = plan.tasks.map((t, idx) => {
    const cleanDeps = Array.from(
      new Set(
        t.dependsOnKeys.filter((dep) => {
          if (!validKeys.has(dep) || dep === t.key) return false;
          const depIdx = indexByKey.get(dep);
          return depIdx !== undefined && depIdx < idx;
        }),
      ),
    );
    return {
      ...t,
      targetFiles: Array.from(
        new Set(
          t.targetFiles
            .map((f) => f.replace(/\\/g, "/").replace(/^\.\/+/, "").trim())
            .filter(Boolean),
        ),
      ),
      dependsOnKeys: cleanDeps,
    };
  });

  const depsByKey = new Map<string, string[]>();
  for (const t of normalizedTasks) {
    depsByKey.set(t.key, [...t.dependsOnKeys]);
  }

  for (let i = 0; i < normalizedTasks.length; i += 1) {
    const earlier = normalizedTasks[i]!;
    const earlierFiles = new Set(earlier.targetFiles.map(normalizeTargetFile));
    if (earlierFiles.size === 0) continue;

    for (let j = i + 1; j < normalizedTasks.length; j += 1) {
      const later = normalizedTasks[j]!;
      const laterFiles = later.targetFiles.map(normalizeTargetFile);
      const overlaps = laterFiles.filter((f) => earlierFiles.has(f));
      if (overlaps.length === 0) continue;

      if (
        earlier.executionGranularity === "ticket" &&
        later.executionGranularity === "ticket" &&
        earlierFiles.size === 1 &&
        laterFiles.length === 1
      ) {
        warnings.add(
          `任务「${later.title}」与「${earlier.title}」均仅修改 ${overlaps[0]}，建议合并为同一工单内 substep 以免上下文碎片化`,
        );
      }

      if (
        !hasPathReachable(later.key, earlier.key, depsByKey) &&
        !hasPathReachable(earlier.key, later.key, depsByKey)
      ) {
        later.dependsOnKeys = Array.from(new Set([...later.dependsOnKeys, earlier.key]));
        depsByKey.set(later.key, [...later.dependsOnKeys]);
        warnings.add(
          `写集重叠防冲突：任务「${later.title}」与「${earlier.title}」均涉及 ${overlaps[0]}，已自动串行依赖 (${earlier.key} -> ${later.key})`,
        );
      }
    }
  }

  return {
    ...plan,
    tasks: normalizedTasks,
    writeScopeWarnings: Array.from(warnings),
  };
}

export interface ExpandedTicketGroup {
  key: string;
  primary: ExploreTodoTask;
  substeps: ExploreTodoTask[];
  dependsOnKeys: string[];
}

/**
 * Folds `substep` items into their preceding parent `ticket` so tight
 * single-module edits execute inside one continuous context rather than
 * fragmenting across multiple Worktrees.
 */
export function groupTasksForExpansion(
  tasks: ReadonlyArray<ExploreTodoTask>,
): ExpandedTicketGroup[] {
  const selected = tasks.filter((t) => t.selected !== false);
  const groups: ExpandedTicketGroup[] = [];
  const keyToGroupKey = new Map<string, string>();

  for (const task of selected) {
    if (task.executionGranularity === "substep" && groups.length > 0) {
      const prev = groups[groups.length - 1]!;
      prev.substeps.push(task);
      keyToGroupKey.set(task.key, prev.key);
      for (const dep of task.dependsOnKeys) {
        const resolved = keyToGroupKey.get(dep) ?? dep;
        if (resolved !== prev.key && !prev.dependsOnKeys.includes(resolved)) {
          prev.dependsOnKeys.push(resolved);
        }
      }
    } else {
      const resolvedDeps = Array.from(
        new Set(
          task.dependsOnKeys
            .map((d) => keyToGroupKey.get(d) ?? d)
            .filter((d) => d !== task.key),
        ),
      );
      groups.push({
        key: task.key,
        primary: task,
        substeps: [],
        dependsOnKeys: resolvedDeps,
      });
      keyToGroupKey.set(task.key, task.key);
    }
  }

  return groups;
}

export const SprintContractSchema = z.object({
  contractId: z.string().min(1),
  lane: IntentLaneSchema.default("L1_fast"),
  verificationDomain: VerificationDomainSchema.default("objective"),
  goals: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
  nonGoalsAndProtectedInvariants: z
    .array(z.string().trim().min(1).max(400))
    .max(12)
    .default([]),
  protectedPaths: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  defaultAssumptions: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
  targetFiles: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  visualAnchorRefs: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(12).default([]),
  sourcePlanId: z.string().trim().min(1).optional(),
});
export type SprintContract = z.infer<typeof SprintContractSchema>;

export function buildDefaultSprintContract(input: {
  contractId: string;
  lane: IntentLane;
  verificationDomain?: VerificationDomain;
  title: string;
  text: string;
  goals?: string[];
  nonGoals?: string[];
  protectedPaths?: string[];
  defaultAssumptions?: string[];
  targetFiles?: string[];
  visualAnchorRefs?: string[];
  acceptanceCriteria?: string[];
  sourcePlanId?: string;
}): SprintContract {
  const nonGoalHints =
    input.nonGoals && input.nonGoals.length > 0
      ? input.nonGoals
      : extractNonGoalHints(input.text);
  const goals =
    input.goals && input.goals.length > 0
      ? input.goals
      : [input.title.trim() || input.text.trim().slice(0, 200)];
  const acceptance =
    input.acceptanceCriteria && input.acceptanceCriteria.length > 0
      ? input.acceptanceCriteria
      : [
          "按授权目标完整落地并保持既有正常功能不回归",
          "全量构建、类型检查与自动化测试全部通过",
        ];

  return SprintContractSchema.parse({
    contractId: input.contractId,
    lane: input.lane,
    verificationDomain: input.verificationDomain ?? "objective",
    goals,
    nonGoalsAndProtectedInvariants: nonGoalHints,
    protectedPaths: input.protectedPaths ?? [],
    defaultAssumptions: input.defaultAssumptions ?? [],
    targetFiles: input.targetFiles ?? [],
    visualAnchorRefs: input.visualAnchorRefs ?? [],
    acceptanceCriteria: acceptance,
    ...(input.sourcePlanId ? { sourcePlanId: input.sourcePlanId } : {}),
  });
}

export function formatSprintContractPromptSection(contract: SprintContract): string {
  const lines = [
    `## 轻量契约与边界保护（Sprint Contract · ${contract.contractId} | 轨道=${contract.lane}）`,
  ];
  if (contract.goals.length > 0) {
    lines.push("### 预期达成目标（Goals）", ...contract.goals.map((g) => `- ${g}`));
  }
  if (contract.nonGoalsAndProtectedInvariants.length > 0) {
    lines.push(
      "### 明确非目标与保护不变量（Non-Goals · 严禁连带破坏）",
      ...contract.nonGoalsAndProtectedInvariants.map((n) => `- ${n}`),
    );
  }
  if (contract.protectedPaths.length > 0) {
    lines.push(
      "### 确定性受保护路径（Protected Paths · 修改将被门禁自动拦截）",
      ...contract.protectedPaths.map((p) => `- \`${p}\``),
    );
  }
  if (contract.defaultAssumptions.length > 0) {
    lines.push(
      "### 默认假设（若需调整以制作人最新指令为准）",
      ...contract.defaultAssumptions.map((a) => `- ${a}`),
    );
  }
  if (contract.targetFiles.length > 0) {
    lines.push(
      "### 预计涉及文件范围",
      ...contract.targetFiles.map((f) => `- \`${f}\``),
    );
  }
  if (contract.visualAnchorRefs.length > 0) {
    lines.push(
      "### 已锁定视觉锚点引用（实机表现须严格对齐）",
      ...contract.visualAnchorRefs.map((v) => `- \`${v}\``),
    );
  }
  if (contract.acceptanceCriteria.length > 0) {
    lines.push(
      "### 验收标准（Acceptance Criteria）",
      ...contract.acceptanceCriteria.map((c) => `- [ ] ${c}`),
    );
  }
  lines.push(
    "",
    "> **高杠杆澄清纪律**：常规命名与实现细节请自行查阅代码决定；仅当遇到范围边界、不可逆契约或强主观审美歧义时，调用 `worker_report(state='blocked', humanAction=...)` 一次最多提 3 题，且每题必须附 `★ 推荐默认` 选项。",
  );
  return lines.join("\n");
}

export const ProjectHookRuleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(160),
  trigger: z.literal("ticket_merged").default("ticket_merged"),
  condition: z
    .object({
      taskTypes: z.array(SchedulingTaskTypeSchema).max(7).optional(),
      excludeTitleRegex: z.string().max(200).optional(),
      minChangedFiles: z.number().int().min(0).max(1000).optional(),
    })
    .default({}),
  action: z.object({
    type: z.literal("enqueue_ticket").default("enqueue_ticket"),
    taskType: SchedulingTaskTypeSchema.default("integration"),
    title: z.string().trim().min(1).max(160),
    roleLabel: z.string().trim().min(1).max(80).default("Release & Integration Engineer"),
    mandate: z.string().trim().min(1).max(2000),
    dependsOnTriggerTicket: z.boolean().default(true),
  }),
  enabled: z.boolean().default(true),
});
export type ProjectHookRule = z.infer<typeof ProjectHookRuleSchema>;

export const ProjectHooksConfigSchema = z.object({
  version: z.literal(1).default(1),
  rules: z.array(ProjectHookRuleSchema).max(20).default([]),
});
export type ProjectHooksConfig = z.infer<typeof ProjectHooksConfigSchema>;

export interface StandingRuleProposal {
  id: string;
  summary: string;
  rule: ProjectHookRule;
}

/**
 * Detects recurring workflow instructions in producer messages (e.g.
 * "以后每次重大改动合入后自动打安卓包并通知我") so UI can offer a 1-click
 * deterministic persistence into `.gamestudio/hooks.json`.
 */
export function detectStandingWorkflowRuleIntent(
  text: string,
): StandingRuleProposal | null {
  const clean = text.trim();
  if (!clean) return null;
  const hasStandingCue = /以后|今后|后面记住|你记住|记住.*每次|每次.*之后|只要.*就/i.test(clean);
  const hasBuildOrPackage = /自动打.*包|打.*安卓.*包|打.*apk|自动构建|自动发版|自动打包/i.test(
    clean,
  );
  if (!hasStandingCue || !hasBuildOrPackage) {
    return null;
  }

  const wantsNotify = /通知|汇报|发消息|告诉我/i.test(clean);
  const isAndroid = /安卓|android|apk/i.test(clean);
  const title = isAndroid
    ? "自动构建最新安卓包并分发通知"
    : "重大改动后自动构建发行产物并通知";
  const mandate = [
    isAndroid
      ? "按项目既定安卓打包脚本与输出目录构建最新安装包，校验产物完整性。"
      : "按项目既定构建发布规范执行打包与产物校验。",
    wantsNotify ? "构建完成后在任务汇报中明确给出下载路径或分发通知信息。" : "",
  ]
    .filter(Boolean)
    .join("");

  return {
    id: isAndroid ? "auto-android-build-after-major-merge" : "auto-release-build-after-major-merge",
    summary: `当 coding / frontend_ui / art_audio 重大改动合入后 → 自动串行派发「${title}」`,
    rule: ProjectHookRuleSchema.parse({
      id: isAndroid
        ? "auto-android-build-after-major-merge"
        : "auto-release-build-after-major-merge",
      name: title,
      trigger: "ticket_merged",
      condition: {
        taskTypes: ["coding", "frontend_ui", "art_audio"],
        excludeTitleRegex: "文档|调研|打包|release|构建",
        minChangedFiles: 1,
      },
      action: {
        type: "enqueue_ticket",
        taskType: "integration",
        title,
        roleLabel: "Release & Integration Engineer",
        mandate,
        dependsOnTriggerTicket: true,
      },
      enabled: true,
    }),
  };
}

export const TasteProfileScopeSchema = z.enum(["studio", "project"]);
export type TasteProfileScope = z.infer<typeof TasteProfileScopeSchema>;

export const TasteProfileCategorySchema = z.enum([
  "aesthetic",
  "interaction",
  "architecture",
  "workflow",
  "guard",
]);
export type TasteProfileCategory = z.infer<typeof TasteProfileCategorySchema>;

export const TasteProfileItemSchema = z.object({
  id: z.string().min(1),
  scope: TasteProfileScopeSchema,
  category: TasteProfileCategorySchema.default("aesthetic"),
  rule: z.string().trim().min(1).max(300),
  rationale: z.string().trim().max(300).optional(),
  enabled: z.boolean().default(true),
  createdAt: z.number().int(),
  sourceTicketId: z.string().trim().max(80).optional(),
});
export type TasteProfileItem = z.infer<typeof TasteProfileItemSchema>;

export const TasteProfileSchema = z.object({
  version: z.literal(1).default(1),
  scope: TasteProfileScopeSchema,
  items: z.array(TasteProfileItemSchema).max(MAX_TASTE_ITEMS_PER_SCOPE).default([]),
  updatedAt: z.number().int(),
});
export type TasteProfile = z.infer<typeof TasteProfileSchema>;

export interface NormalizedDecisionCard {
  question: string;
  options: string[];
  truncatedCount: number;
}

/**
 * Enforces strategic friction caps (<= 3 numbered questions per decision card)
 * and ensures a recommended default choice is present to minimize cognitive load.
 */
export function normalizeProductDecisionCard(input: {
  question: string;
  options: ReadonlyArray<string>;
}): NormalizedDecisionCard {
  const rawQuestion = (input.question ?? "").trim();
  const lines = rawQuestion.split(/\r?\n/);
  const questionBlocks: Array<{ header?: string; lines: string[] }> = [];
  const introLines: string[] = [];
  let currentBlock: { lines: string[] } | null = null;

  const numberedLineRe = /^\s*(?:[1-9][0-9]*[.)、:]|[①②③④⑤⑥⑦⑧⑨⑩]|Q[1-9][0-9]*[:：.])\s+/i;

  for (const line of lines) {
    if (numberedLineRe.test(line)) {
      currentBlock = { lines: [line] };
      questionBlocks.push(currentBlock);
    } else if (currentBlock) {
      currentBlock.lines.push(line);
    } else {
      introLines.push(line);
    }
  }

  let finalQuestion = rawQuestion;
  let truncatedCount = 0;
  if (questionBlocks.length > MAX_DECISION_QUESTIONS) {
    truncatedCount = questionBlocks.length - MAX_DECISION_QUESTIONS;
    const keptBlocks = questionBlocks.slice(0, MAX_DECISION_QUESTIONS);
    finalQuestion = [
      ...introLines.filter((l) => l.trim().length > 0),
      ...keptBlocks.flatMap((b) => b.lines),
      "",
      `_（为降低决策负担，其余 ${truncatedCount} 项次要细节已由系统按默认规范自动推进）_`,
    ]
      .join("\n")
      .trim();
  }

  const cleanOptions = input.options.map((o) => o.trim()).filter(Boolean);
  let normalizedOptions: string[];
  if (cleanOptions.length === 0) {
    normalizedOptions = [
      "★ 推荐默认：确认并按当前默认方案执行",
      "我补充具体调整要求",
    ];
  } else if (cleanOptions.some((o) => /推荐|★/.test(o))) {
    normalizedOptions = cleanOptions;
  } else {
    normalizedOptions = [
      `★ 推荐默认：${cleanOptions[0]}`,
      ...cleanOptions.slice(1),
    ];
  }

  return {
    question: finalQuestion,
    options: normalizedOptions,
    truncatedCount,
  };
}

export function classifyDecisionChannel(
  payload: Record<string, unknown>,
): "product" | "ops_quiet" {
  if (
    payload.opsCategory === "dirty_workspace" ||
    payload.opsCategory === "network_retry" ||
    payload.opsCategory === "runtime_health" ||
    payload.silentOpsAlert === true
  ) {
    return "ops_quiet";
  }
  return "product";
}
