import { z } from "zod";
import type { SchedulingTaskType } from "./scheduling-routing.js";
import { SessionPurposeSchema } from "./session-lineage.js";

/** 结构化任务报告类型：按真实交付性质区分版式与维度 */
export const TaskReportTypeSchema = z.enum([
  "engineering_feature",
  "bugfix_investigation",
  "ui_ux_craft",
  "art_asset",
  "game_design",
  "research_evaluation",
  "qa_verification",
  "release_ops",
]);
export type TaskReportType = z.infer<typeof TaskReportTypeSchema>;

export const TASK_REPORT_TYPES: ReadonlyArray<TaskReportType> = [
  "engineering_feature",
  "bugfix_investigation",
  "ui_ux_craft",
  "art_asset",
  "game_design",
  "research_evaluation",
  "qa_verification",
  "release_ops",
];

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

/** 缺陷排查与修复专属领域字段 */
export const TaskReportBugfixDataSchema = z.object({
  symptom: z.string().trim().max(2000).optional().default(""),
  reproductionSteps: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  rootCause: z.string().trim().max(3000).optional().default(""),
  fixStrategy: z.string().trim().max(3000).optional().default(""),
  regressionChecks: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  blastRadius: z.string().trim().max(1500).optional().default(""),
});
export type TaskReportBugfixData = z.infer<typeof TaskReportBugfixDataSchema>;

/** 界面视觉与交互体验改前/改后对比条目 */
export const TaskReportUiInteractionChangeSchema = z.object({
  area: z.string().trim().min(1).max(200),
  before: z.string().trim().max(800).optional().default(""),
  after: z.string().trim().max(800).optional().default(""),
  rationale: z.string().trim().max(1000).optional().default(""),
});
export type TaskReportUiInteractionChange = z.infer<
  typeof TaskReportUiInteractionChangeSchema
>;

/** 界面视觉与交互体验专属领域字段 */
export const TaskReportUiUxDataSchema = z.object({
  visualDirection: z.string().trim().max(2000).optional().default(""),
  interactionChanges: z
    .array(TaskReportUiInteractionChangeSchema)
    .max(25)
    .optional()
    .default([]),
  designTokensOrStyles: z
    .array(z.string().trim().min(1).max(400))
    .max(30)
    .optional()
    .default([]),
  responsiveAndThemeChecks: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  visualShowcasePaths: z
    .array(z.string().trim().min(1).max(300))
    .max(40)
    .optional()
    .default([]),
});
export type TaskReportUiUxData = z.infer<typeof TaskReportUiUxDataSchema>;

export const TaskReportArtAssetKindSchema = z.enum([
  "2d",
  "3d",
  "vfx",
  "ui",
  "audio",
  "shader",
  "other",
]);
export type TaskReportArtAssetKind = z.infer<typeof TaskReportArtAssetKindSchema>;

/** 美术与视听资产规格条目 */
export const TaskReportArtAssetSpecSchema = z.object({
  name: z.string().trim().min(1).max(200),
  assetType: TaskReportArtAssetKindSchema.optional().default("other"),
  path: z.string().trim().max(300).optional().default(""),
  specs: z.string().trim().max(600).optional().default(""),
  notes: z.string().trim().max(800).optional().default(""),
});
export type TaskReportArtAssetSpec = z.infer<typeof TaskReportArtAssetSpecSchema>;

/** 美术与视听资产专属领域字段 */
export const TaskReportArtAudioDataSchema = z.object({
  creativeDirection: z.string().trim().max(2000).optional().default(""),
  styleRationale: z.string().trim().max(2000).optional().default(""),
  assetSpecs: z
    .array(TaskReportArtAssetSpecSchema)
    .max(40)
    .optional()
    .default([]),
  productionPipeline: z.string().trim().max(2500).optional().default(""),
  engineIntegrationNotes: z.string().trim().max(2000).optional().default(""),
  reviewChecklist: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
});
export type TaskReportArtAudioData = z.infer<typeof TaskReportArtAudioDataSchema>;

export const TaskReportRequirementStateValueSchema = z.enum([
  "locked",
  "target",
  "assumption",
]);
export type TaskReportRequirementStateValue = z.infer<
  typeof TaskReportRequirementStateValueSchema
>;

/** 策划三态需求条目 */
export const TaskReportRequirementStateItemSchema = z.object({
  item: z.string().trim().min(1).max(400),
  state: TaskReportRequirementStateValueSchema.optional().default("target"),
  note: z.string().trim().max(600).optional().default(""),
});
export type TaskReportRequirementStateItem = z.infer<
  typeof TaskReportRequirementStateItemSchema
>;

/** 玩法与系统策划专属领域字段 */
export const TaskReportDesignDataSchema = z.object({
  designGoals: z
    .array(z.string().trim().min(1).max(400))
    .max(20)
    .optional()
    .default([]),
  coreMechanics: z.string().trim().max(3500).optional().default(""),
  balanceAndFormulas: z.string().trim().max(3000).optional().default(""),
  requirementStates: z
    .array(TaskReportRequirementStateItemSchema)
    .max(40)
    .optional()
    .default([]),
  playerFlowOrScenarios: z
    .array(z.string().trim().min(1).max(500))
    .max(20)
    .optional()
    .default([]),
  openQuestions: z
    .array(z.string().trim().min(1).max(500))
    .max(20)
    .optional()
    .default([]),
});
export type TaskReportDesignData = z.infer<typeof TaskReportDesignDataSchema>;

export const TaskReportFindingConfidenceSchema = z.enum([
  "verified",
  "inferred",
  "pending",
]);
export type TaskReportFindingConfidence = z.infer<
  typeof TaskReportFindingConfidenceSchema
>;

/** 调研证据条目 */
export const TaskReportResearchFindingSchema = z.object({
  claim: z.string().trim().min(1).max(800),
  evidence: z.string().trim().max(1000).optional().default(""),
  confidence: TaskReportFindingConfidenceSchema.optional().default("inferred"),
});
export type TaskReportResearchFinding = z.infer<
  typeof TaskReportResearchFindingSchema
>;

export const TaskReportOptionVerdictSchema = z.enum([
  "recommended",
  "viable",
  "rejected",
]);
export type TaskReportOptionVerdict = z.infer<
  typeof TaskReportOptionVerdictSchema
>;

/** 调研候选方案对比条目 */
export const TaskReportResearchOptionSchema = z.object({
  option: z.string().trim().min(1).max(300),
  pros: z
    .array(z.string().trim().min(1).max(400))
    .max(15)
    .optional()
    .default([]),
  cons: z
    .array(z.string().trim().min(1).max(400))
    .max(15)
    .optional()
    .default([]),
  verdict: TaskReportOptionVerdictSchema.optional().default("viable"),
});
export type TaskReportResearchOption = z.infer<
  typeof TaskReportResearchOptionSchema
>;

/** 调研与方案评估专属领域字段 */
export const TaskReportResearchDataSchema = z.object({
  researchQuestions: z
    .array(z.string().trim().min(1).max(500))
    .max(20)
    .optional()
    .default([]),
  methodology: z.string().trim().max(2000).optional().default(""),
  findings: z
    .array(TaskReportResearchFindingSchema)
    .max(30)
    .optional()
    .default([]),
  optionsComparison: z
    .array(TaskReportResearchOptionSchema)
    .max(15)
    .optional()
    .default([]),
  recommendation: z.string().trim().max(2500).optional().default(""),
  nextActions: z
    .array(z.string().trim().min(1).max(500))
    .max(20)
    .optional()
    .default([]),
});
export type TaskReportResearchData = z.infer<typeof TaskReportResearchDataSchema>;

export const TaskReportQaVerdictSchema = z.enum([
  "pass",
  "conditional_pass",
  "fail",
]);
export type TaskReportQaVerdict = z.infer<typeof TaskReportQaVerdictSchema>;

export const TaskReportQaCaseResultSchema = z.enum([
  "pass",
  "fail",
  "skipped",
]);
export type TaskReportQaCaseResult = z.infer<typeof TaskReportQaCaseResultSchema>;

/** QA 测试矩阵条目 */
export const TaskReportQaMatrixItemSchema = z.object({
  area: z.string().trim().min(1).max(200),
  method: z.string().trim().max(300).optional().default(""),
  result: TaskReportQaCaseResultSchema.optional().default("pass"),
  evidence: z.string().trim().max(800).optional().default(""),
});
export type TaskReportQaMatrixItem = z.infer<typeof TaskReportQaMatrixItemSchema>;

export const TaskReportQaDefectSeveritySchema = z.enum([
  "hard_fail",
  "p1",
  "p2",
]);
export type TaskReportQaDefectSeverity = z.infer<
  typeof TaskReportQaDefectSeveritySchema
>;

export const TaskReportQaDefectStatusSchema = z.enum([
  "open",
  "fixed",
  "waived",
]);
export type TaskReportQaDefectStatus = z.infer<
  typeof TaskReportQaDefectStatusSchema
>;

/** QA 发现缺陷条目 */
export const TaskReportQaDefectItemSchema = z.object({
  severity: TaskReportQaDefectSeveritySchema.optional().default("p1"),
  title: z.string().trim().min(1).max(240),
  detail: z.string().trim().max(1200).optional().default(""),
  status: TaskReportQaDefectStatusSchema.optional().default("open"),
});
export type TaskReportQaDefectItem = z.infer<typeof TaskReportQaDefectItemSchema>;

/** QA 验收与质量审计专属领域字段 */
export const TaskReportQaDataSchema = z.object({
  verdict: TaskReportQaVerdictSchema.optional().default("pass"),
  testScope: z.string().trim().max(2000).optional().default(""),
  testMatrix: z
    .array(TaskReportQaMatrixItemSchema)
    .max(40)
    .optional()
    .default([]),
  defects: z
    .array(TaskReportQaDefectItemSchema)
    .max(40)
    .optional()
    .default([]),
  coverageSummary: z.string().trim().max(1500).optional().default(""),
});
export type TaskReportQaData = z.infer<typeof TaskReportQaDataSchema>;

/** 发布运维产物或同步条目 */
export const TaskReportReleaseArtifactSchema = z.object({
  name: z.string().trim().min(1).max(240),
  target: z.string().trim().max(400).optional().default(""),
  status: z.string().trim().max(120).optional().default(""),
  notes: z.string().trim().max(600).optional().default(""),
});
export type TaskReportReleaseArtifact = z.infer<
  typeof TaskReportReleaseArtifactSchema
>;

/** 发布运维与文档整理专属领域字段 */
export const TaskReportReleaseOpsDataSchema = z.object({
  releaseScope: z.string().trim().max(2000).optional().default(""),
  changeLog: z
    .array(z.string().trim().min(1).max(500))
    .max(40)
    .optional()
    .default([]),
  artifacts: z
    .array(TaskReportReleaseArtifactSchema)
    .max(30)
    .optional()
    .default([]),
  operationsSteps: z
    .array(z.string().trim().min(1).max(500))
    .max(30)
    .optional()
    .default([]),
  rollbackPlan: z.string().trim().max(2000).optional().default(""),
});
export type TaskReportReleaseOpsData = z.infer<
  typeof TaskReportReleaseOpsDataSchema
>;

/** 类型化任务报告领域扩展数据容器 */
export const TaskReportTypedDataSchema = z.object({
  bugfix: TaskReportBugfixDataSchema.optional(),
  uiUx: TaskReportUiUxDataSchema.optional(),
  artAudio: TaskReportArtAudioDataSchema.optional(),
  design: TaskReportDesignDataSchema.optional(),
  research: TaskReportResearchDataSchema.optional(),
  qa: TaskReportQaDataSchema.optional(),
  releaseOps: TaskReportReleaseOpsDataSchema.optional(),
});
export type TaskReportTypedData = z.infer<typeof TaskReportTypedDataSchema>;

/** Worker MCP / API 提交的通用 + 类型化结构化任务报告负载 */
export const TaskReportPayloadSchema = z.object({
  reportType: TaskReportTypeSchema.optional(),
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
  typedData: TaskReportTypedDataSchema.optional().default({}),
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

export const TaskReportRecordLineageFieldsSchema = z.object({
  sourceSessionId: z.string().trim().min(1).nullable().optional(),
  initiatorMemberId: z.string().trim().min(1).nullable().optional(),
  initiatorDisplayName: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  sessionPurpose: SessionPurposeSchema.nullable().optional(),
  isPersonalSessionReport: z.boolean().optional(),
});
export type TaskReportRecordLineageFields = z.infer<
  typeof TaskReportRecordLineageFieldsSchema
>;

/** PUT /api/projects/:projectId/task-reports/:taskId 请求体 */
export const UpsertTaskReportSchema = TaskReportPayloadSchema.extend({
  title: z.string().trim().min(1).max(200).optional(),
  sourceSessionId: z.string().trim().min(1).nullable().optional(),
  initiatorMemberId: z.string().trim().min(1).nullable().optional(),
  initiatorDisplayName: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  sessionPurpose: SessionPurposeSchema.nullable().optional(),
  isPersonalSessionReport: z.boolean().optional(),
});
export type UpsertTaskReportInput = z.infer<typeof UpsertTaskReportSchema>;

/** 安全解析查询参数中的布尔标志（支持 boolean / 1 / 0 / "true" / "false"） */
export const CoercedBooleanFlagSchema = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") {
    const clean = val.trim().toLowerCase();
    if (clean === "1" || clean === "true") return true;
    if (clean === "0" || clean === "false" || clean === "") return false;
  }
  return val;
}, z.boolean());

/** GET /api/projects/:projectId/task-reports 查询参数 */
export const ListTaskReportsQuerySchema = z.object({
  status: z.enum(["all", "done", "active", "attention"]).optional(),
  source: z.union([TaskReportSourceSchema, z.literal("all")]).optional(),
  reportType: z.union([TaskReportTypeSchema, z.literal("all")]).optional(),
  role: z.string().trim().max(80).optional(),
  q: z.string().trim().max(200).optional(),
  workItemId: z.string().trim().min(1).optional(),
  unlinkedOnly: CoercedBooleanFlagSchema.optional(),
  personalOnly: CoercedBooleanFlagSchema.optional(),
  initiatorMemberId: z.string().trim().min(1).optional(),
  sessionPurpose: z.union([SessionPurposeSchema, z.literal("all")]).optional(),
});
export type ListTaskReportsQuery = z.infer<typeof ListTaskReportsQuerySchema>;

export type TaskReportSectionKey =
  | "decisions"
  | "implementation"
  | "technicalChoices"
  | "outcome"
  | "architecture";

export type TaskReportIconKey =
  | "cpu"
  | "wrench"
  | "palette"
  | "image"
  | "lightbulb"
  | "search-check"
  | "shield-check"
  | "rocket";

export type TaskReportTypedDataKey = keyof TaskReportTypedData;

export interface TaskReportDimensionSpec {
  key: string;
  label: string;
}

export interface TaskReportTypeSpec {
  id: TaskReportType;
  label: string;
  shortLabel: string;
  tagline: string;
  icon: TaskReportIconKey;
  typedKey: TaskReportTypedDataKey | null;
  dimensions: ReadonlyArray<TaskReportDimensionSpec>;
  workerGuidance: string;
}

/** 八类任务报告单一事实源规范表 */
export const TASK_REPORT_TYPE_SPECS: ReadonlyArray<TaskReportTypeSpec> = [
  {
    id: "engineering_feature",
    label: "功能与架构实现",
    shortLabel: "功能架构",
    tagline: "聚焦架构边界、技术选型取舍、关键决策、实施路径与工程门禁结果",
    icon: "cpu",
    typedKey: null,
    dimensions: [
      { key: "decisions", label: "关键决策" },
      { key: "technicalChoices", label: "技术选型" },
      { key: "architecture", label: "架构设计" },
      { key: "implementation", label: "实施方案" },
      { key: "outcome", label: "达成效果" },
    ],
    workerGuidance:
      "填写 reportType=\"engineering_feature\"，完整交代关键决策（decisions）、技术选型（technicalChoices）、整体架构（architecture）、实施步骤与改动文件（implementation）及验收效果（outcome）。",
  },
  {
    id: "bugfix_investigation",
    label: "缺陷排查与修复",
    shortLabel: "缺陷修复",
    tagline: "聚焦问题现象、根因定位、修复取舍、改动范围与回归验证",
    icon: "wrench",
    typedKey: "bugfix",
    dimensions: [
      { key: "rootCause", label: "根因定位" },
      { key: "fixPlan", label: "修复实施" },
      { key: "decisions", label: "修复取舍与影响" },
      { key: "verification", label: "回归验证与结论" },
    ],
    workerGuidance:
      "填写 reportType=\"bugfix_investigation\"，重点填写 typedData.bugfix（symptom、reproductionSteps、rootCause、fixStrategy、regressionChecks、blastRadius），并说明关键决策（decisions）、改动文件（implementation.changedFiles）和验证结论（outcome）；无需硬填架构设计。",
  },
  {
    id: "ui_ux_craft",
    label: "界面与交互设计",
    shortLabel: "界面交互",
    tagline: "聚焦视觉成品效果、改前改后对比、设计依据、样式令牌与多端双主题验收",
    icon: "palette",
    typedKey: "uiUx",
    dimensions: [
      { key: "visualSummary", label: "视觉与交互效果" },
      { key: "rationale", label: "交互依据与决策" },
      { key: "implementation", label: "组件实现与样式" },
      { key: "verification", label: "多端与主题验收" },
    ],
    workerGuidance:
      "填写 reportType=\"ui_ux_craft\"，重点填写 typedData.uiUx（visualDirection、interactionChanges[area/before/after/rationale]、designTokensOrStyles、responsiveAndThemeChecks、visualShowcasePaths），截图路径同时放入 processArtifactPaths，清晰展现改了哪里、为什么这样改以及双主题/多端实机效果。",
  },
  {
    id: "art_asset",
    label: "美术与视听资产",
    shortLabel: "美术视听",
    tagline: "聚焦成品展示、风格方向与创作依据、资产规格清单、制作管线与视听质检",
    icon: "image",
    typedKey: "artAudio",
    dimensions: [
      { key: "creativeDirection", label: "风格方向与创作依据" },
      { key: "assetDeliverables", label: "视听成品与规格" },
      { key: "productionProcess", label: "制作管线与集成" },
      { key: "qualityCheck", label: "视听质检与验收" },
    ],
    workerGuidance:
      "填写 reportType=\"art_asset\"，重点填写 typedData.artAudio（creativeDirection、styleRationale、assetSpecs[name/assetType/path/specs/notes]、productionPipeline、engineIntegrationNotes、reviewChecklist），成品图/音视频路径填入 processArtifactPaths；无需填写代码架构字段。",
  },
  {
    id: "game_design",
    label: "玩法与系统策划",
    shortLabel: "玩法策划",
    tagline: "聚焦体验目标、核心机制与数值边界、三态需求锁定与待拍板问题",
    icon: "lightbulb",
    typedKey: "design",
    dimensions: [
      { key: "designCore", label: "体验目标与核心机制" },
      { key: "decisionsAndRationale", label: "设计决策与需求锁定" },
      { key: "deliverables", label: "策划产出与文档" },
      { key: "validation", label: "推演校验与待拍板" },
    ],
    workerGuidance:
      "填写 reportType=\"game_design\"，重点填写 typedData.design（designGoals、coreMechanics、balanceAndFormulas、requirementStates[item/state(locked|target|assumption)/note]、playerFlowOrScenarios、openQuestions），并在 wikiDocsUpdated 中关联固化的策划案；突出设计权衡（decisions）与待制作人拍板事项。",
  },
  {
    id: "research_evaluation",
    label: "调研与方案评估",
    shortLabel: "调研评估",
    tagline: "聚焦推荐结论、候选方案横向对比、调研方法与分级证据账本",
    icon: "search-check",
    typedKey: "research",
    dimensions: [
      { key: "scopeAndMethod", label: "调研问题与方法" },
      { key: "findingsAndEvidence", label: "关键发现与证据" },
      { key: "comparisonAndRationale", label: "方案对比与取舍" },
      { key: "recommendation", label: "推荐结论与下一步" },
    ],
    workerGuidance:
      "填写 reportType=\"research_evaluation\"，重点填写 typedData.research（researchQuestions、methodology、findings[claim/evidence/confidence(verified|inferred|pending)]、optionsComparison[option/pros/cons/verdict]、recommendation、nextActions），让制作人一眼看到最终推荐方案、为什么选它以及下一步行动。",
  },
  {
    id: "qa_verification",
    label: "QA 验收与质量审计",
    shortLabel: "QA 验收",
    tagline: "聚焦放行判定结论、分级缺陷清单、测试覆盖矩阵与实机留证",
    icon: "shield-check",
    typedKey: "qa",
    dimensions: [
      { key: "verdict", label: "验收结论与范围" },
      { key: "testMatrix", label: "测试矩阵与覆盖" },
      { key: "evidence", label: "留证与门禁依据" },
      { key: "defectsAndFollowups", label: "缺陷清单与放行跟进" },
    ],
    workerGuidance:
      "填写 reportType=\"qa_verification\"，重点填写 typedData.qa（verdict(pass|conditional_pass|fail)、testScope、testMatrix[area/method/result/evidence]、defects[severity(hard_fail|p1|p2)/title/detail/status]、coverageSummary），并在 processArtifactPaths 附带截图/实测留证路径。",
  },
  {
    id: "release_ops",
    label: "发布运维与文档整理",
    shortLabel: "发布运维",
    tagline: "聚焦发布/整理范围、变更明细、执行流水、校验结果与回滚预案",
    icon: "rocket",
    typedKey: "releaseOps",
    dimensions: [
      { key: "scopeAndChanges", label: "发布范围与变更" },
      { key: "execution", label: "执行步骤与操作" },
      { key: "rationale", label: "变更决策与策略" },
      { key: "verificationAndRollback", label: "校验与回滚预案" },
    ],
    workerGuidance:
      "填写 reportType=\"release_ops\"，重点填写 typedData.releaseOps（releaseScope、changeLog、artifacts[name/target/status/notes]、operationsSteps、rollbackPlan），并附上更新的 Wiki 文档或发布产物路径。",
  },
];

export function getTaskReportTypeSpec(
  reportType: TaskReportType,
): TaskReportTypeSpec {
  return (
    TASK_REPORT_TYPE_SPECS.find((item) => item.id === reportType) ??
    TASK_REPORT_TYPE_SPECS[0]!
  );
}

const REPORT_TYPE_ALIASES: Readonly<Record<string, TaskReportType>> = {
  engineering_feature: "engineering_feature",
  engineering: "engineering_feature",
  feature: "engineering_feature",
  coding: "engineering_feature",
  "功能架构": "engineering_feature",
  "功能与架构实现": "engineering_feature",
  bugfix_investigation: "bugfix_investigation",
  bugfix: "bugfix_investigation",
  bug: "bugfix_investigation",
  hotfix: "bugfix_investigation",
  "缺陷修复": "bugfix_investigation",
  "缺陷排查与修复": "bugfix_investigation",
  ui_ux_craft: "ui_ux_craft",
  ui_ux: "ui_ux_craft",
  ui: "ui_ux_craft",
  ux: "ui_ux_craft",
  frontend_ui: "ui_ux_craft",
  "界面交互": "ui_ux_craft",
  "界面与交互设计": "ui_ux_craft",
  art_asset: "art_asset",
  art_audio: "art_asset",
  art: "art_asset",
  audio: "art_asset",
  vfx: "art_asset",
  "美术视听": "art_asset",
  "美术与视听资产": "art_asset",
  game_design: "game_design",
  design: "game_design",
  gdd: "game_design",
  "玩法策划": "game_design",
  "玩法与系统策划": "game_design",
  research_evaluation: "research_evaluation",
  research: "research_evaluation",
  evaluation: "research_evaluation",
  "调研评估": "research_evaluation",
  "调研与方案评估": "research_evaluation",
  qa_verification: "qa_verification",
  qa_verify: "qa_verification",
  qa: "qa_verification",
  "qa 验收": "qa_verification",
  "qa 验收与质量审计": "qa_verification",
  release_ops: "release_ops",
  release: "release_ops",
  docs_ops: "release_ops",
  integration: "release_ops",
  "发布运维": "release_ops",
  "发布运维与文档整理": "release_ops",
};

/** 规范化任意任务报告类型输入（支持英文枚举、历史别名与中文标签） */
export function normalizeTaskReportType(raw: unknown): TaskReportType | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = TaskReportTypeSchema.safeParse(trimmed);
  if (direct.success) return direct.data;
  const lower = trimmed.toLowerCase();
  if (REPORT_TYPE_ALIASES[lower]) {
    return REPORT_TYPE_ALIASES[lower]!;
  }
  const snake = lower.replace(/[\s-]+/g, "_");
  return REPORT_TYPE_ALIASES[snake] ?? null;
}

function hasNonEmptyBugfixData(d?: TaskReportBugfixData): boolean {
  if (!d) return false;
  return Boolean(
    d.symptom.trim() ||
      d.reproductionSteps.length > 0 ||
      d.rootCause.trim() ||
      d.fixStrategy.trim() ||
      d.regressionChecks.length > 0 ||
      d.blastRadius.trim(),
  );
}

function hasNonEmptyUiUxData(d?: TaskReportUiUxData): boolean {
  if (!d) return false;
  return Boolean(
    d.visualDirection.trim() ||
      d.interactionChanges.length > 0 ||
      d.designTokensOrStyles.length > 0 ||
      d.responsiveAndThemeChecks.length > 0 ||
      d.visualShowcasePaths.length > 0,
  );
}

function hasNonEmptyArtAudioData(d?: TaskReportArtAudioData): boolean {
  if (!d) return false;
  return Boolean(
    d.creativeDirection.trim() ||
      d.styleRationale.trim() ||
      d.assetSpecs.length > 0 ||
      d.productionPipeline.trim() ||
      d.engineIntegrationNotes.trim() ||
      d.reviewChecklist.length > 0,
  );
}

function hasNonEmptyDesignData(d?: TaskReportDesignData): boolean {
  if (!d) return false;
  return Boolean(
    d.designGoals.length > 0 ||
      d.coreMechanics.trim() ||
      d.balanceAndFormulas.trim() ||
      d.requirementStates.length > 0 ||
      d.playerFlowOrScenarios.length > 0 ||
      d.openQuestions.length > 0,
  );
}

function hasNonEmptyResearchData(d?: TaskReportResearchData): boolean {
  if (!d) return false;
  return Boolean(
    d.researchQuestions.length > 0 ||
      d.methodology.trim() ||
      d.findings.length > 0 ||
      d.optionsComparison.length > 0 ||
      d.recommendation.trim() ||
      d.nextActions.length > 0,
  );
}

function hasNonEmptyQaData(d?: TaskReportQaData): boolean {
  if (!d) return false;
  return Boolean(
    d.verdict !== undefined ||
      d.testScope.trim() ||
      d.testMatrix.length > 0 ||
      d.defects.length > 0 ||
      d.coverageSummary.trim(),
  );
}

function hasNonEmptyReleaseOpsData(d?: TaskReportReleaseOpsData): boolean {
  if (!d) return false;
  return Boolean(
    d.releaseScope.trim() ||
      d.changeLog.length > 0 ||
      d.artifacts.length > 0 ||
      d.operationsSteps.length > 0 ||
      d.rollbackPlan.trim(),
  );
}

function detectTypedDataReportType(
  typedData?: TaskReportTypedData | null,
): TaskReportType | null {
  if (!typedData) return null;
  if (hasNonEmptyArtAudioData(typedData.artAudio)) return "art_asset";
  if (hasNonEmptyUiUxData(typedData.uiUx)) return "ui_ux_craft";
  if (hasNonEmptyBugfixData(typedData.bugfix)) return "bugfix_investigation";
  if (hasNonEmptyResearchData(typedData.research)) return "research_evaluation";
  if (hasNonEmptyDesignData(typedData.design)) return "game_design";
  if (hasNonEmptyQaData(typedData.qa)) return "qa_verification";
  if (hasNonEmptyReleaseOpsData(typedData.releaseOps)) return "release_ops";
  return null;
}

/**
 * 确定性识别任务报告类型。
 * 优先级：显式 reportType > typedData 非空领域子块 > taskType + 任务活动/标题/授权文本启发式。
 */
export function resolveTaskReportType(input: {
  explicitReportType?: unknown;
  typedData?: TaskReportTypedData | null;
  taskType?: SchedulingTaskType | string | null;
  roleLabel?: string | null;
  title?: string | null;
  mandate?: string | null;
  processArtifactKinds?: ReadonlyArray<string> | null;
}): { reportType: TaskReportType; inferred: boolean } {
  const explicit = normalizeTaskReportType(input.explicitReportType);
  if (explicit) {
    return { reportType: explicit, inferred: false };
  }

  const fromTyped = detectTypedDataReportType(input.typedData);
  if (fromTyped) {
    return { reportType: fromTyped, inferred: true };
  }

  const role = (input.roleLabel ?? "").trim();
  const title = (input.title ?? "").trim();
  const mandate = (input.mandate ?? "").trim();
  const roleAndTitle = `${role} ${title}`;
  const full = `${role} ${title} ${mandate.slice(0, 400)}`;
  const taskType = (input.taskType ?? "").trim();

  const isResearchLike =
    /调研|竞品|可行性|对比分析|选型评估|评估报告|\b(research|researcher|benchmark|survey|evaluation)\b/i.test(
      roleAndTitle,
    );
  const isBugfixLike =
    /修复|缺陷|\bbug\b|\bfix\b|\bhotfix\b|排查|排错|报错|崩溃|异常|卡死|不生效|失效|\bregression\b|\bdebugger\b/i.test(
      roleAndTitle,
    );
  const isQaAuditLike =
    /盲审|验收|质量审计|回归测试|\b(qa|auditor|audit|verifier|qa_verify|playwright)\b/i.test(
      roleAndTitle,
    );
  const isArtLike =
    /美术|原画|立绘|图标|贴图|粒子|特效|音效|音频|\bbgm\b|音乐|建模|骨骼|\b(art|artist|vfx|shader|audio|sound|music|blender)\b/i.test(
      roleAndTitle,
    );
  const isUiLike =
    /前端|界面|视觉|交互|排版|样式|调色板|主题|动效|\b(frontend|ui|ux|visual)\b/i.test(
      roleAndTitle,
    );
  const isReleaseLike =
    /发版|发布|打包|\bapk\b|\bdmg\b|热更新|部署|合并冲突|集成修复|文档整理|wiki\s*整理|\b(release|ops|integrator|docs_ops)\b/i.test(
      roleAndTitle,
    );
  const isDesignLike =
    /策划|玩法|数值|关卡|剧情|\b(gdd|prd)\b|\b(designer|planner)\b/i.test(
      roleAndTitle,
    );

  if (taskType === "art_audio") {
    return { reportType: "art_asset", inferred: true };
  }
  if (taskType === "qa_verify") {
    if (isBugfixLike && !isQaAuditLike) {
      return { reportType: "bugfix_investigation", inferred: true };
    }
    return { reportType: "qa_verification", inferred: true };
  }
  if (taskType === "frontend_ui") {
    if (
      isBugfixLike &&
      !/重设计|设计|打磨|排版|视觉|主题|交互|样式|布局/i.test(title)
    ) {
      return { reportType: "bugfix_investigation", inferred: true };
    }
    return { reportType: "ui_ux_craft", inferred: true };
  }
  if (taskType === "design") {
    if (isResearchLike) {
      return { reportType: "research_evaluation", inferred: true };
    }
    return { reportType: "game_design", inferred: true };
  }
  if (taskType === "docs_ops" || taskType === "integration") {
    if (isResearchLike) {
      return { reportType: "research_evaluation", inferred: true };
    }
    return { reportType: "release_ops", inferred: true };
  }

  // coding 或未明确 taskType：结合任务活动与标题精细识别
  if (isArtLike && !/修复|bug|后端|接口/i.test(title)) {
    return { reportType: "art_asset", inferred: true };
  }
  if (isQaAuditLike && !isBugfixLike) {
    return { reportType: "qa_verification", inferred: true };
  }
  if (isResearchLike) {
    return { reportType: "research_evaluation", inferred: true };
  }
  if (
    isBugfixLike &&
    !/从零|新架构|全新功能|重设计/i.test(title)
  ) {
    return { reportType: "bugfix_investigation", inferred: true };
  }
  if (isUiLike && !/后端|数据库|调度|服务端|api/i.test(title)) {
    return { reportType: "ui_ux_craft", inferred: true };
  }
  if (isDesignLike && !/实现|编码|接口|服务端|前端/i.test(title)) {
    return { reportType: "game_design", inferred: true };
  }
  if (isReleaseLike && !/新功能|架构|组件/i.test(full)) {
    return { reportType: "release_ops", inferred: true };
  }

  const kinds = input.processArtifactKinds ?? [];
  if (
    kinds.length > 0 &&
    kinds.every((k) => k === "image" || k === "audio" || k === "video") &&
    !/代码|接口|前端|服务端/i.test(title)
  ) {
    return { reportType: "art_asset", inferred: true };
  }

  return { reportType: "engineering_feature", inferred: true };
}

export interface TaskReportCompletenessDimension {
  key: string;
  label: string;
  satisfied: boolean;
}

export interface TaskReportCompleteness {
  score: number;
  total: number;
  missingSections: string[];
  dimensions?: TaskReportCompletenessDimension[];
}

/** 按报告类型计算结构化任务报告在对应核心维度的完整度（默认按 engineering_feature 五维保持兼容） */
export function computeTaskReportCompleteness(
  payload: Pick<
    TaskReportPayload,
    | "decisions"
    | "implementation"
    | "technicalChoices"
    | "outcome"
    | "architecture"
  > &
    Partial<
      Pick<
        TaskReportPayload,
        "reportType" | "typedData" | "processArtifactPaths" | "wikiDocsUpdated"
      >
    >,
  reportType?: TaskReportType,
): TaskReportCompleteness {
  const resolvedType = reportType ?? payload.reportType ?? "engineering_feature";
  const spec = getTaskReportTypeSpec(resolvedType);

  const decisions = payload.decisions ?? [];
  const techChoices = payload.technicalChoices ?? [];
  const arch = payload.architecture;
  const impl = payload.implementation;
  const outcome = payload.outcome;
  const typed = payload.typedData ?? {};
  const artifactPaths = payload.processArtifactPaths ?? [];
  const wikiDocs = payload.wikiDocsUpdated ?? [];

  const hasImpl = Boolean(
    impl &&
      (impl.approach.trim().length > 0 ||
        impl.steps.length > 0 ||
        impl.changedFiles.length > 0),
  );
  const hasArch = Boolean(
    arch &&
      (arch.overview.trim().length > 0 ||
        arch.modules.length > 0 ||
        arch.dataFlow.trim().length > 0 ||
        arch.boundaries.length > 0),
  );
  const hasOutcome = Boolean(
    outcome &&
      (outcome.achieved.trim().length > 0 ||
        outcome.metrics.length > 0 ||
        outcome.verification.trim().length > 0),
  );

  let satisfiedMap: Record<string, boolean>;

  switch (resolvedType) {
    case "bugfix_investigation": {
      const bug = typed.bugfix;
      satisfiedMap = {
        rootCause: Boolean(
          bug &&
            (bug.rootCause.trim().length > 0 ||
              bug.symptom.trim().length > 0 ||
              bug.reproductionSteps.length > 0),
        ),
        fixPlan: Boolean(
          (bug && bug.fixStrategy.trim().length > 0) || hasImpl,
        ),
        decisions: Boolean(
          decisions.length > 0 ||
            techChoices.length > 0 ||
            (bug && bug.blastRadius.trim().length > 0),
        ),
        verification: Boolean(
          (bug && bug.regressionChecks.length > 0) || hasOutcome,
        ),
      };
      break;
    }
    case "ui_ux_craft": {
      const ui = typed.uiUx;
      satisfiedMap = {
        visualSummary: Boolean(
          (ui &&
            (ui.visualDirection.trim().length > 0 ||
              ui.interactionChanges.length > 0 ||
              ui.visualShowcasePaths.length > 0)) ||
            artifactPaths.length > 0 ||
            (outcome?.achieved.trim().length ?? 0) > 0,
        ),
        rationale: Boolean(
          decisions.length > 0 ||
            techChoices.length > 0 ||
            (ui &&
              (ui.interactionChanges.some((c) => c.rationale.trim().length > 0) ||
                ui.designTokensOrStyles.length > 0)),
        ),
        implementation: Boolean(
          hasImpl || (ui && ui.designTokensOrStyles.length > 0),
        ),
        verification: Boolean(
          (ui && ui.responsiveAndThemeChecks.length > 0) ||
            (outcome &&
              (outcome.verification.trim().length > 0 ||
                outcome.metrics.length > 0)),
        ),
      };
      break;
    }
    case "art_asset": {
      const art = typed.artAudio;
      satisfiedMap = {
        creativeDirection: Boolean(
          (art &&
            (art.creativeDirection.trim().length > 0 ||
              art.styleRationale.trim().length > 0)) ||
            decisions.length > 0,
        ),
        assetDeliverables: Boolean(
          (art && art.assetSpecs.length > 0) ||
            artifactPaths.length > 0 ||
            (impl?.changedFiles.length ?? 0) > 0 ||
            (outcome?.achieved.trim().length ?? 0) > 0,
        ),
        productionProcess: Boolean(
          (art &&
            (art.productionPipeline.trim().length > 0 ||
              art.engineIntegrationNotes.trim().length > 0)) ||
            hasImpl,
        ),
        qualityCheck: Boolean(
          (art && art.reviewChecklist.length > 0) ||
            (outcome &&
              (outcome.verification.trim().length > 0 ||
                outcome.metrics.length > 0)),
        ),
      };
      break;
    }
    case "game_design": {
      const des = typed.design;
      satisfiedMap = {
        designCore: Boolean(
          des &&
            (des.designGoals.length > 0 ||
              des.coreMechanics.trim().length > 0 ||
              des.balanceAndFormulas.trim().length > 0 ||
              des.playerFlowOrScenarios.length > 0),
        ),
        decisionsAndRationale: Boolean(
          decisions.length > 0 ||
            techChoices.length > 0 ||
            (des && des.requirementStates.length > 0),
        ),
        deliverables: Boolean(
          wikiDocs.length > 0 || artifactPaths.length > 0 || hasImpl,
        ),
        validation: Boolean(
          hasOutcome || (des && des.openQuestions.length > 0),
        ),
      };
      break;
    }
    case "research_evaluation": {
      const res = typed.research;
      satisfiedMap = {
        scopeAndMethod: Boolean(
          (res &&
            (res.researchQuestions.length > 0 ||
              res.methodology.trim().length > 0)) ||
            (impl?.approach.trim().length ?? 0) > 0 ||
            (impl?.steps.length ?? 0) > 0,
        ),
        findingsAndEvidence: Boolean(
          (res && res.findings.length > 0) ||
            artifactPaths.length > 0 ||
            (outcome?.metrics.length ?? 0) > 0,
        ),
        comparisonAndRationale: Boolean(
          (res && res.optionsComparison.length > 0) ||
            decisions.length > 0 ||
            techChoices.length > 0,
        ),
        recommendation: Boolean(
          (res &&
            (res.recommendation.trim().length > 0 ||
              res.nextActions.length > 0)) ||
            hasOutcome,
        ),
      };
      break;
    }
    case "qa_verification": {
      const qa = typed.qa;
      satisfiedMap = {
        verdict: Boolean(
          (qa &&
            (qa.testScope.trim().length > 0 ||
              qa.verdict !== undefined)) ||
            (outcome?.achieved.trim().length ?? 0) > 0,
        ),
        testMatrix: Boolean(
          (qa &&
            (qa.testMatrix.length > 0 ||
              qa.coverageSummary.trim().length > 0)) ||
            hasImpl,
        ),
        evidence: Boolean(
          (outcome?.verification.trim().length ?? 0) > 0 ||
            artifactPaths.length > 0 ||
            decisions.length > 0 ||
            (qa && qa.testMatrix.some((m) => m.evidence.trim().length > 0)),
        ),
        defectsAndFollowups: Boolean(
          (qa && (qa.defects.length > 0 || qa.verdict === "pass")) ||
            (outcome?.risksOrFollowups.length ?? 0) > 0 ||
            (outcome?.metrics.length ?? 0) > 0,
        ),
      };
      break;
    }
    case "release_ops": {
      const rel = typed.releaseOps;
      satisfiedMap = {
        scopeAndChanges: Boolean(
          (rel &&
            (rel.releaseScope.trim().length > 0 ||
              rel.changeLog.length > 0 ||
              rel.artifacts.length > 0)) ||
            wikiDocs.length > 0 ||
            (outcome?.achieved.trim().length ?? 0) > 0,
        ),
        execution: Boolean(
          (rel && rel.operationsSteps.length > 0) || hasImpl,
        ),
        rationale: Boolean(
          decisions.length > 0 ||
            techChoices.length > 0 ||
            (rel && rel.releaseScope.trim().length > 0),
        ),
        verificationAndRollback: Boolean(
          (rel && rel.rollbackPlan.trim().length > 0) ||
            (outcome &&
              (outcome.verification.trim().length > 0 ||
                outcome.metrics.length > 0)),
        ),
      };
      break;
    }
    case "engineering_feature":
    default: {
      satisfiedMap = {
        decisions: decisions.length > 0,
        technicalChoices: techChoices.length > 0,
        architecture: hasArch,
        implementation: hasImpl,
        outcome: hasOutcome,
      };
      break;
    }
  }

  const dimensions: TaskReportCompletenessDimension[] = spec.dimensions.map(
    (dim) => ({
      key: dim.key,
      label: dim.label,
      satisfied: Boolean(satisfiedMap[dim.key]),
    }),
  );
  const missingSections = dimensions
    .filter((d) => !d.satisfied)
    .map((d) => d.key);

  return {
    score: dimensions.length - missingSections.length,
    total: dimensions.length,
    missingSections,
    dimensions,
  };
}

/** 为派单 Worker 生成按工单特征动态适配的结构化任务报告指引 */
export function buildWorkerTaskReportPromptSection(input: {
  taskType?: SchedulingTaskType | string | null;
  roleLabel?: string | null;
  title?: string | null;
  mandate?: string | null;
}): string {
  const resolved = resolveTaskReportType({
    taskType: input.taskType,
    roleLabel: input.roleLabel,
    title: input.title,
    mandate: input.mandate,
  });
  const spec = getTaskReportTypeSpec(resolved.reportType);
  return [
    "## Wiki 准入边界与类型化任务报告规范",
    "- **Wiki 仅沉淀最终固化的核心知识资产**（策划案 GDD、核心决策 ADR、长期架构设计、UI/美术设计规范、验证基线）。**禁止**把单次任务的实施记录、修复日志、发版流水或验收过程写入 `docs/` 充当 Wiki 文档。",
    `- **类型化任务报告收口（推荐类型：\`${spec.id}\` · ${spec.label}）**：结单调用 \`worker_request_merge\` 或 \`worker_report(state='ready')\` 时，请附带结构化 \`taskReport\`，让制作人一眼看清**这一次具体是怎么做出来的、有哪些关键决策或取舍、最终效果如何**。`,
    `- **本任务填报重点**：${spec.workerGuidance}`,
    "- **类型自选与零硬凑原则**：如实际交付更契合其他类型（`engineering_feature` / `bugfix_investigation` / `ui_ux_craft` / `art_asset` / `game_design` / `research_evaluation` / `qa_verification` / `release_ops`），可自主指定 `reportType`；不适用本任务的字段（例如美术/策划任务中的架构设计）留空即可，勿编造凑数。",
  ].join("\n");
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

function extractStringLike(item: unknown, preferredKeys: readonly string[]): string {
  if (typeof item === "string") return item.trim();
  if (typeof item === "number" || typeof item === "boolean") return String(item);
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const rec = item as Record<string, unknown>;
    for (const k of preferredKeys) {
      const val = rec[k];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  }
  return "";
}

function coerceStringArray(
  value: unknown,
  maxItemLen: number,
  maxItems: number,
  preferredKeys: readonly string[] = ["path", "file", "name", "label", "title", "text", "summary"],
): string[] {
  if (typeof value === "string") {
    const single = clampString(value, maxItemLen);
    return single ? [single] : [];
  }
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    const rawStr = extractStringLike(item, preferredKeys);
    const clamped = clampString(rawStr, maxItemLen);
    if (clamped.length > 0) {
      out.push(clamped);
    }
  }
  return out;
}

function deriveShortTitle(text: string, fallback: string): string {
  const firstClause = text.split(/[\r\n。；;]+/)[0]?.trim() || text.trim();
  return clampString(firstClause, 60) || fallback;
}

const VALID_DECISION_OWNERS = new Set<TaskReportDecisionOwner>([
  "producer",
  "worker",
  "constraint",
  "team",
]);

const VALID_ART_ASSET_KINDS = new Set<TaskReportArtAssetKind>([
  "2d",
  "3d",
  "vfx",
  "ui",
  "audio",
  "shader",
  "other",
]);
const VALID_REQUIREMENT_STATES = new Set<TaskReportRequirementStateValue>([
  "locked",
  "target",
  "assumption",
]);
const VALID_CONFIDENCE_VALUES = new Set<TaskReportFindingConfidence>([
  "verified",
  "inferred",
  "pending",
]);
const VALID_OPTION_VERDICTS = new Set<TaskReportOptionVerdict>([
  "recommended",
  "viable",
  "rejected",
]);
const VALID_QA_VERDICTS = new Set<TaskReportQaVerdict>([
  "pass",
  "conditional_pass",
  "fail",
]);
const VALID_QA_CASE_RESULTS = new Set<TaskReportQaCaseResult>([
  "pass",
  "fail",
  "skipped",
]);
const VALID_QA_DEFECT_SEVERITIES = new Set<TaskReportQaDefectSeverity>([
  "hard_fail",
  "p1",
  "p2",
]);
const VALID_QA_DEFECT_STATUSES = new Set<TaskReportQaDefectStatus>([
  "open",
  "fixed",
  "waived",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseTypedDataLenient(rawTyped: unknown): TaskReportTypedData {
  const rec = asRecord(rawTyped);
  const typedData: TaskReportTypedData = {};

  const rawBugfix = rec.bugfix;
  if (rawBugfix && typeof rawBugfix === "object" && !Array.isArray(rawBugfix)) {
    const b = rawBugfix as Record<string, unknown>;
    typedData.bugfix = {
      symptom: clampString(b.symptom ?? b.issue ?? b.phenomenon, 2000),
      reproductionSteps: coerceStringArray(
        b.reproductionSteps ?? b.reproSteps ?? b.steps,
        400,
        20,
      ),
      rootCause: clampString(b.rootCause ?? b.cause ?? b.reason, 3000),
      fixStrategy: clampString(b.fixStrategy ?? b.fix ?? b.solution, 3000),
      regressionChecks: coerceStringArray(
        b.regressionChecks ?? b.checks ?? b.regression,
        400,
        20,
      ),
      blastRadius: clampString(b.blastRadius ?? b.impact, 1500),
    };
  }

  const rawUiUx = rec.uiUx ?? rec.ui_ux;
  if (rawUiUx && typeof rawUiUx === "object" && !Array.isArray(rawUiUx)) {
    const u = rawUiUx as Record<string, unknown>;
    const interactionChanges: TaskReportUiInteractionChange[] = [];
    if (Array.isArray(u.interactionChanges)) {
      for (const item of u.interactionChanges) {
        if (interactionChanges.length >= 25) break;
        if (typeof item === "string") {
          const text = clampString(item, 800);
          if (text) {
            interactionChanges.push({
              area: deriveShortTitle(text, "交互优化"),
              before: "",
              after: text,
              rationale: "",
            });
          }
          continue;
        }
        const cr = asRecord(item);
        const area = clampString(cr.area ?? cr.component ?? cr.title ?? cr.name, 200);
        const after = clampString(cr.after ?? cr.change ?? cr.to, 800);
        const before = clampString(cr.before ?? cr.from, 800);
        const rationale = clampString(cr.rationale ?? cr.why ?? cr.reason, 1000);
        if (area || after) {
          interactionChanges.push({
            area: area || deriveShortTitle(after, "交互变更"),
            before,
            after,
            rationale,
          });
        }
      }
    }
    typedData.uiUx = {
      visualDirection: clampString(u.visualDirection ?? u.direction ?? u.style, 2000),
      interactionChanges,
      designTokensOrStyles: coerceStringArray(
        u.designTokensOrStyles ?? u.tokens ?? u.styles,
        400,
        30,
      ),
      responsiveAndThemeChecks: coerceStringArray(
        u.responsiveAndThemeChecks ?? u.themeChecks ?? u.checks,
        400,
        20,
      ),
      visualShowcasePaths: coerceStringArray(
        u.visualShowcasePaths ?? u.screenshots ?? u.images,
        300,
        40,
      ),
    };
  }

  const rawArt = rec.artAudio ?? rec.art_audio ?? rec.art;
  if (rawArt && typeof rawArt === "object" && !Array.isArray(rawArt)) {
    const a = rawArt as Record<string, unknown>;
    const assetSpecs: TaskReportArtAssetSpec[] = [];
    if (Array.isArray(a.assetSpecs)) {
      for (const item of a.assetSpecs) {
        if (assetSpecs.length >= 40) break;
        if (typeof item === "string") {
          const text = clampString(item, 200);
          if (text) {
            assetSpecs.push({
              name: text,
              assetType: "other",
              path: "",
              specs: "",
              notes: "",
            });
          }
          continue;
        }
        const sr = asRecord(item);
        const name = clampString(sr.name ?? sr.title ?? sr.asset ?? sr.path, 200);
        if (!name) continue;
        const rawType = typeof sr.assetType === "string" ? sr.assetType.trim().toLowerCase() : "";
        const assetType = VALID_ART_ASSET_KINDS.has(rawType as TaskReportArtAssetKind)
          ? (rawType as TaskReportArtAssetKind)
          : "other";
        assetSpecs.push({
          name,
          assetType,
          path: clampString(sr.path ?? sr.file, 300),
          specs: clampString(sr.specs ?? sr.spec ?? sr.budget, 600),
          notes: clampString(sr.notes ?? sr.note, 800),
        });
      }
    }
    typedData.artAudio = {
      creativeDirection: clampString(a.creativeDirection ?? a.direction ?? a.concept, 2000),
      styleRationale: clampString(a.styleRationale ?? a.rationale ?? a.why, 2000),
      assetSpecs,
      productionPipeline: clampString(a.productionPipeline ?? a.pipeline ?? a.workflow, 2500),
      engineIntegrationNotes: clampString(a.engineIntegrationNotes ?? a.integration, 2000),
      reviewChecklist: coerceStringArray(a.reviewChecklist ?? a.checklist, 400, 20),
    };
  }

  const rawDesign = rec.design ?? rec.gameDesign;
  if (rawDesign && typeof rawDesign === "object" && !Array.isArray(rawDesign)) {
    const d = rawDesign as Record<string, unknown>;
    const requirementStates: TaskReportRequirementStateItem[] = [];
    if (Array.isArray(d.requirementStates)) {
      for (const item of d.requirementStates) {
        if (requirementStates.length >= 40) break;
        if (typeof item === "string") {
          const text = clampString(item, 400);
          if (text) {
            requirementStates.push({ item: text, state: "target", note: "" });
          }
          continue;
        }
        const rr = asRecord(item);
        const text = clampString(rr.item ?? rr.name ?? rr.title ?? rr.requirement, 400);
        if (!text) continue;
        const rawState = typeof rr.state === "string" ? rr.state.trim().toLowerCase() : "";
        const state = VALID_REQUIREMENT_STATES.has(rawState as TaskReportRequirementStateValue)
          ? (rawState as TaskReportRequirementStateValue)
          : "target";
        requirementStates.push({
          item: text,
          state,
          note: clampString(rr.note ?? rr.rationale, 600),
        });
      }
    }
    typedData.design = {
      designGoals: coerceStringArray(d.designGoals ?? d.goals, 400, 20),
      coreMechanics: clampString(d.coreMechanics ?? d.mechanics ?? d.coreLoop, 3500),
      balanceAndFormulas: clampString(d.balanceAndFormulas ?? d.balance ?? d.formulas, 3000),
      requirementStates,
      playerFlowOrScenarios: coerceStringArray(
        d.playerFlowOrScenarios ?? d.scenarios ?? d.flows,
        500,
        20,
      ),
      openQuestions: coerceStringArray(d.openQuestions ?? d.questions, 500, 20),
    };
  }

  const rawResearch = rec.research;
  if (rawResearch && typeof rawResearch === "object" && !Array.isArray(rawResearch)) {
    const r = rawResearch as Record<string, unknown>;
    const findings: TaskReportResearchFinding[] = [];
    if (Array.isArray(r.findings)) {
      for (const item of r.findings) {
        if (findings.length >= 30) break;
        if (typeof item === "string") {
          const text = clampString(item, 800);
          if (text) {
            findings.push({ claim: text, evidence: "", confidence: "inferred" });
          }
          continue;
        }
        const fr = asRecord(item);
        const claim = clampString(fr.claim ?? fr.finding ?? fr.summary ?? fr.title, 800);
        if (!claim) continue;
        const rawConf = typeof fr.confidence === "string" ? fr.confidence.trim().toLowerCase() : "";
        const confidence = VALID_CONFIDENCE_VALUES.has(rawConf as TaskReportFindingConfidence)
          ? (rawConf as TaskReportFindingConfidence)
          : "inferred";
        findings.push({
          claim,
          evidence: clampString(fr.evidence ?? fr.source ?? fr.proof, 1000),
          confidence,
        });
      }
    }
    const optionsComparison: TaskReportResearchOption[] = [];
    if (Array.isArray(r.optionsComparison)) {
      for (const item of r.optionsComparison) {
        if (optionsComparison.length >= 15) break;
        if (typeof item === "string") {
          const text = clampString(item, 300);
          if (text) {
            optionsComparison.push({ option: text, pros: [], cons: [], verdict: "viable" });
          }
          continue;
        }
        const or = asRecord(item);
        const option = clampString(or.option ?? or.name ?? or.title, 300);
        if (!option) continue;
        const rawVerdict = typeof or.verdict === "string" ? or.verdict.trim().toLowerCase() : "";
        const verdict = VALID_OPTION_VERDICTS.has(rawVerdict as TaskReportOptionVerdict)
          ? (rawVerdict as TaskReportOptionVerdict)
          : "viable";
        optionsComparison.push({
          option,
          pros: coerceStringArray(or.pros, 400, 15),
          cons: coerceStringArray(or.cons, 400, 15),
          verdict,
        });
      }
    }
    typedData.research = {
      researchQuestions: coerceStringArray(
        r.researchQuestions ?? r.questions,
        500,
        20,
      ),
      methodology: clampString(r.methodology ?? r.method ?? r.approach, 2000),
      findings,
      optionsComparison,
      recommendation: clampString(r.recommendation ?? r.conclusion, 2500),
      nextActions: coerceStringArray(r.nextActions ?? r.nextSteps ?? r.actions, 500, 20),
    };
  }

  const rawQa = rec.qa;
  if (rawQa && typeof rawQa === "object" && !Array.isArray(rawQa)) {
    const q = rawQa as Record<string, unknown>;
    const rawVerdict = typeof q.verdict === "string" ? q.verdict.trim().toLowerCase() : "";
    const verdict = VALID_QA_VERDICTS.has(rawVerdict as TaskReportQaVerdict)
      ? (rawVerdict as TaskReportQaVerdict)
      : "pass";
    const testMatrix: TaskReportQaMatrixItem[] = [];
    if (Array.isArray(q.testMatrix)) {
      for (const item of q.testMatrix) {
        if (testMatrix.length >= 40) break;
        if (typeof item === "string") {
          const text = clampString(item, 200);
          if (text) {
            testMatrix.push({ area: text, method: "", result: "pass", evidence: "" });
          }
          continue;
        }
        const mr = asRecord(item);
        const area = clampString(mr.area ?? mr.name ?? mr.case ?? mr.title, 200);
        if (!area) continue;
        const rawRes = typeof mr.result === "string" ? mr.result.trim().toLowerCase() : "";
        const result = VALID_QA_CASE_RESULTS.has(rawRes as TaskReportQaCaseResult)
          ? (rawRes as TaskReportQaCaseResult)
          : "pass";
        testMatrix.push({
          area,
          method: clampString(mr.method ?? mr.type, 300),
          result,
          evidence: clampString(mr.evidence ?? mr.detail, 800),
        });
      }
    }
    const defects: TaskReportQaDefectItem[] = [];
    if (Array.isArray(q.defects)) {
      for (const item of q.defects) {
        if (defects.length >= 40) break;
        if (typeof item === "string") {
          const text = clampString(item, 240);
          if (text) {
            defects.push({ severity: "p1", title: text, detail: "", status: "open" });
          }
          continue;
        }
        const dr = asRecord(item);
        const title = clampString(dr.title ?? dr.issue ?? dr.summary, 240);
        if (!title) continue;
        const rawSev = typeof dr.severity === "string" ? dr.severity.trim().toLowerCase() : "";
        const severity = VALID_QA_DEFECT_SEVERITIES.has(rawSev as TaskReportQaDefectSeverity)
          ? (rawSev as TaskReportQaDefectSeverity)
          : "p1";
        const rawStatus = typeof dr.status === "string" ? dr.status.trim().toLowerCase() : "";
        const status = VALID_QA_DEFECT_STATUSES.has(rawStatus as TaskReportQaDefectStatus)
          ? (rawStatus as TaskReportQaDefectStatus)
          : "open";
        defects.push({
          severity,
          title,
          detail: clampString(dr.detail ?? dr.description, 1200),
          status,
        });
      }
    }
    typedData.qa = {
      verdict,
      testScope: clampString(q.testScope ?? q.scope, 2000),
      testMatrix,
      defects,
      coverageSummary: clampString(q.coverageSummary ?? q.coverage, 1500),
    };
  }

  const rawRel = rec.releaseOps ?? rec.release_ops ?? rec.release;
  if (rawRel && typeof rawRel === "object" && !Array.isArray(rawRel)) {
    const r = rawRel as Record<string, unknown>;
    const artifacts: TaskReportReleaseArtifact[] = [];
    if (Array.isArray(r.artifacts)) {
      for (const item of r.artifacts) {
        if (artifacts.length >= 30) break;
        if (typeof item === "string") {
          const text = clampString(item, 240);
          if (text) {
            artifacts.push({ name: text, target: "", status: "", notes: "" });
          }
          continue;
        }
        const ar = asRecord(item);
        const name = clampString(ar.name ?? ar.title ?? ar.path, 240);
        if (!name) continue;
        artifacts.push({
          name,
          target: clampString(ar.target ?? ar.platform ?? ar.destination, 400),
          status: clampString(ar.status, 120),
          notes: clampString(ar.notes ?? ar.note, 600),
        });
      }
    }
    typedData.releaseOps = {
      releaseScope: clampString(r.releaseScope ?? r.scope, 2000),
      changeLog: coerceStringArray(r.changeLog ?? r.changes, 500, 40),
      artifacts,
      operationsSteps: coerceStringArray(r.operationsSteps ?? r.steps, 500, 30),
      rollbackPlan: clampString(r.rollbackPlan ?? r.rollback, 2000),
    };
  }

  return typedData;
}

/**
 * 宽容解析任务报告负载（用于读取历史持久化记录、自动合成记录以及 Worker MCP 容错入参）：
 * 支持 JSON 字符串、纯文本降级、常见别名映射、单字符串转数组、超长安全截断与空值裁剪。
 */
export function parseTaskReportPayloadLenient(raw: unknown): TaskReportPayload {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return TaskReportPayloadSchema.parse({});
    }
    if (trimmed.startsWith("{")) {
      try {
        return parseTaskReportPayloadLenient(JSON.parse(trimmed));
      } catch {
        // Fall back to executiveSummary if malformed JSON
      }
    }
    return TaskReportPayloadSchema.parse({
      executiveSummary: clampString(trimmed, 4000),
    });
  }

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
      if (typeof item === "string") {
        const decisionText = clampString(item, 2000);
        if (!decisionText) continue;
        decisions.push({
          title: deriveShortTitle(decisionText, "关键决策"),
          decision: decisionText,
          rationale: "",
          alternatives: [],
          owner: "worker",
        });
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const decision = clampString(
        rec.decision ?? rec.choice ?? rec.summary ?? rec.content ?? rec.title,
        2000,
      );
      if (!decision) continue;
      const title =
        clampString(rec.title ?? rec.topic ?? rec.name, 200) ||
        deriveShortTitle(decision, "关键决策");
      const rawOwner =
        typeof rec.owner === "string" &&
        VALID_DECISION_OWNERS.has(rec.owner as TaskReportDecisionOwner)
          ? (rec.owner as TaskReportDecisionOwner)
          : "worker";
      decisions.push({
        title,
        decision,
        rationale: clampString(rec.rationale ?? rec.reason ?? rec.why, 2000),
        alternatives: coerceStringArray(rec.alternatives, 400, 12),
        owner: rawOwner,
      });
    }
  }

  const technicalChoices: TaskReportTechnicalChoice[] = [];
  if (Array.isArray(obj.technicalChoices)) {
    for (const item of obj.technicalChoices) {
      if (technicalChoices.length >= 40) break;
      if (typeof item === "string") {
        const chosen = clampString(item, 1000);
        if (!chosen) continue;
        technicalChoices.push({
          topic: deriveShortTitle(chosen, "技术选型"),
          chosen,
          alternatives: [],
          rationale: chosen,
        });
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const chosen = clampString(
        rec.chosen ?? rec.choice ?? rec.selected ?? rec.decision ?? rec.option ?? rec.technology,
        1000,
      );
      const topic =
        clampString(rec.topic ?? rec.title ?? rec.name ?? rec.area, 200) ||
        (chosen ? deriveShortTitle(chosen, "技术选型") : "");
      const rationale =
        clampString(rec.rationale ?? rec.reason ?? rec.why, 2000) || chosen;
      if (!topic || !chosen) continue;
      const tradeoffs =
        typeof rec.tradeoffs === "string"
          ? clampString(rec.tradeoffs, 1000)
          : Array.isArray(rec.tradeoffs)
            ? clampString(coerceStringArray(rec.tradeoffs, 400, 10).join("; "), 1000)
            : "";
      technicalChoices.push({
        topic,
        chosen,
        alternatives: coerceStringArray(rec.alternatives, 400, 12),
        rationale,
        ...(tradeoffs ? { tradeoffs } : {}),
      });
    }
  }

  const rawArchObj =
    obj.architecture &&
    typeof obj.architecture === "object" &&
    !Array.isArray(obj.architecture)
      ? (obj.architecture as Record<string, unknown>)
      : {};
  const archOverview =
    typeof obj.architecture === "string"
      ? clampString(obj.architecture, 4000)
      : clampString(rawArchObj.overview ?? rawArchObj.summary ?? rawArchObj.description, 4000);
  const modules: TaskReportArchitectureModule[] = [];
  if (Array.isArray(rawArchObj.modules)) {
    for (const item of rawArchObj.modules) {
      if (modules.length >= 30) break;
      if (typeof item === "string") {
        const clean = item.trim();
        if (!clean) continue;
        const sepIdx = clean.search(/[:：]/);
        if (sepIdx > 0) {
          const name = clampString(clean.slice(0, sepIdx), 160);
          const responsibility = clampString(clean.slice(sepIdx + 1), 600);
          if (name && responsibility) {
            modules.push({ name, responsibility, paths: [] });
          }
        } else {
          modules.push({
            name: deriveShortTitle(clean, "模块"),
            responsibility: clampString(clean, 600),
            paths: [],
          });
        }
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const name = clampString(rec.name ?? rec.module ?? rec.title, 160);
      const responsibility = clampString(
        rec.responsibility ?? rec.description ?? rec.role ?? rec.summary,
        600,
      );
      if (!name || !responsibility) continue;
      modules.push({
        name,
        responsibility,
        paths: coerceStringArray(rec.paths ?? rec.files ?? rec.file ?? rec.path, 300, 20),
      });
    }
  }
  const rawDataFlow = rawArchObj.dataFlow;
  const archDataFlow = Array.isArray(rawDataFlow)
    ? clampString(coerceStringArray(rawDataFlow, 400, 20).join(" -> "), 3000)
    : clampString(rawDataFlow, 3000);
  const diagramMermaid = clampString(rawArchObj.diagramMermaid, 6000);

  const rawImplObj =
    obj.implementation &&
    typeof obj.implementation === "object" &&
    !Array.isArray(obj.implementation)
      ? (obj.implementation as Record<string, unknown>)
      : {};
  const implApproach =
    typeof obj.implementation === "string"
      ? clampString(obj.implementation, 4000)
      : clampString(
          rawImplObj.approach ?? rawImplObj.summary ?? rawImplObj.description ?? rawImplObj.plan,
          4000,
        );
  const implSteps = Array.isArray(obj.implementation)
    ? coerceStringArray(obj.implementation, 500, 30)
    : coerceStringArray(rawImplObj.steps, 500, 30);
  const implChangedFiles = coerceStringArray(
    rawImplObj.changedFiles ?? rawImplObj.files ?? rawImplObj.modifiedFiles,
    300,
    100,
  );

  const rawOutcomeObj =
    obj.outcome && typeof obj.outcome === "object" && !Array.isArray(obj.outcome)
      ? (obj.outcome as Record<string, unknown>)
      : {};
  const outcomeAchieved =
    typeof obj.outcome === "string"
      ? clampString(obj.outcome, 4000)
      : clampString(rawOutcomeObj.achieved ?? rawOutcomeObj.summary ?? rawOutcomeObj.result, 4000);
  let outcomeMetrics: string[] = [];
  if (
    rawOutcomeObj.metrics &&
    typeof rawOutcomeObj.metrics === "object" &&
    !Array.isArray(rawOutcomeObj.metrics)
  ) {
    outcomeMetrics = Object.entries(rawOutcomeObj.metrics as Record<string, unknown>)
      .slice(0, 20)
      .map(([k, v]) => clampString(`${k}: ${String(v)}`, 400))
      .filter(Boolean);
  } else {
    outcomeMetrics = coerceStringArray(rawOutcomeObj.metrics, 400, 20);
  }
  const rawVerification = rawOutcomeObj.verification;
  const outcomeVerification = Array.isArray(rawVerification)
    ? clampString(coerceStringArray(rawVerification, 600, 20).join("\n"), 4000)
    : clampString(rawVerification, 4000);
  const outcomeRisks = coerceStringArray(
    rawOutcomeObj.risksOrFollowups ??
      rawOutcomeObj.risks ??
      rawOutcomeObj.followups ??
      rawOutcomeObj.followUps,
    400,
    20,
  );

  const normalizedReportType = normalizeTaskReportType(obj.reportType ?? obj.report_type);
  const parsedTypedData = parseTypedDataLenient(obj.typedData ?? obj.typed_data);

  return TaskReportPayloadSchema.parse({
    ...(normalizedReportType ? { reportType: normalizedReportType } : {}),
    executiveSummary: clampString(obj.executiveSummary ?? obj.summary, 4000),
    decisions,
    technicalChoices,
    architecture: {
      overview: archOverview,
      modules,
      dataFlow: archDataFlow,
      boundaries: coerceStringArray(rawArchObj.boundaries, 400, 20),
      ...(diagramMermaid ? { diagramMermaid } : {}),
    },
    implementation: {
      approach: implApproach,
      steps: implSteps,
      changedFiles: implChangedFiles,
    },
    outcome: {
      achieved: outcomeAchieved,
      metrics: outcomeMetrics,
      verification: outcomeVerification,
      risksOrFollowups: outcomeRisks,
    },
    typedData: parsedTypedData,
    processArtifactPaths: coerceStringArray(obj.processArtifactPaths, 300, 60),
    wikiDocsUpdated: coerceStringArray(obj.wikiDocsUpdated, 300, 40),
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
