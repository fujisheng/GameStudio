import { z } from "zod";

/** 报告批注关联目标类型：五维结构化任务报告 / 报告关联或知识库文档 / 创意报告 */
export const ReportAnnotationTargetKindSchema = z.enum([
  "task_report",
  "document",
  "explore_plan",
]);
export type ReportAnnotationTargetKind = z.infer<
  typeof ReportAnnotationTargetKindSchema
>;

/** 批注分类：问题待修 / 优化建议 / 疑问待核实 / 延伸后续 */
export const ReportAnnotationKindSchema = z.enum([
  "issue",
  "suggestion",
  "question",
  "followup",
]);
export type ReportAnnotationKind = z.infer<typeof ReportAnnotationKindSchema>;

/** 批注生命周期状态：待处理 / 已转总控任务 / 已解决 */
export const ReportAnnotationStatusSchema = z.enum([
  "open",
  "converted",
  "resolved",
]);
export type ReportAnnotationStatus = z.infer<
  typeof ReportAnnotationStatusSchema
>;

/** 总控转任务拆单偏好：总控智能拆分 / 合并单任务 / 拆分多任务 */
export const ReportAnnotationSplitStrategySchema = z.enum([
  "auto",
  "single",
  "multiple",
]);
export type ReportAnnotationSplitStrategy = z.infer<
  typeof ReportAnnotationSplitStrategySchema
>;

/** 批注原文锚点定位（支持区块定位与划词文本指纹） */
export const ReportAnnotationAnchorSchema = z.object({
  sectionKey: z.string().trim().min(1).max(120).nullable().optional(),
  sectionLabel: z.string().trim().min(1).max(200).nullable().optional(),
  quoteText: z.string().trim().min(1).max(1000).nullable().optional(),
  prefixText: z.string().trim().max(160).nullable().optional(),
  suffixText: z.string().trim().max(160).nullable().optional(),
});
export type ReportAnnotationAnchor = z.infer<
  typeof ReportAnnotationAnchorSchema
>;

/** 单条报告批注记录 */
export const ReportAnnotationSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().min(1),
  targetTitle: z.string(),
  sourceTaskId: z.string().nullable(),
  kind: ReportAnnotationKindSchema,
  status: ReportAnnotationStatusSchema,
  anchor: ReportAnnotationAnchorSchema,
  commentMd: z.string().min(1),
  authorName: z.string().min(1),
  conversionId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  resolvedAt: z.number().int().nullable(),
});
export type ReportAnnotation = z.infer<typeof ReportAnnotationSchema>;

/** 总控依据批注派发出的关联工单 */
export const ReportAnnotationDerivedTicketSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  roleLabel: z.string(),
  status: z.string(),
  linkKind: z.enum(["created", "attached"]),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ReportAnnotationDerivedTicket = z.infer<
  typeof ReportAnnotationDerivedTicketSchema
>;

/** 批注转任务后的总控调度回溯状态 */
export const ReportAnnotationConversionDispatchStateSchema = z.enum([
  "dispatching",
  "assigned",
  "completed",
  "attention",
]);
export type ReportAnnotationConversionDispatchState = z.infer<
  typeof ReportAnnotationConversionDispatchStateSchema
>;

/** 一次报告批注转任务的持久化记录及关联派发工单 */
export const ReportAnnotationConversionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().min(1),
  targetTitle: z.string(),
  dispatchMessageId: z.string().min(1),
  annotationIds: z.array(z.string().min(1)),
  splitStrategy: ReportAnnotationSplitStrategySchema,
  producerNote: z.string(),
  compiledPromptMd: z.string(),
  dispatchState: ReportAnnotationConversionDispatchStateSchema,
  derivedTickets: z.array(ReportAnnotationDerivedTicketSchema),
  createdAt: z.number().int(),
});
export type ReportAnnotationConversion = z.infer<
  typeof ReportAnnotationConversionSchema
>;

/** 随用户派发消息持久化于 dispatch_messages.payload_json 的来源标记 */
export const ReportReviewConversionPayloadSchema = z.object({
  conversionId: z.string().min(1),
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().min(1),
  targetTitle: z.string(),
  sourceTaskId: z.string().nullable().optional(),
  splitStrategy: ReportAnnotationSplitStrategySchema,
  annotationIds: z.array(z.string().min(1)),
  annotationCount: z.number().int().positive(),
  producerNote: z.string().optional(),
});
export type ReportReviewConversionPayload = z.infer<
  typeof ReportReviewConversionPayloadSchema
>;

/** GET /api/projects/:projectId/report-annotations 查询参数 */
export const ListReportAnnotationsQuerySchema = z.object({
  targetKind: ReportAnnotationTargetKindSchema.optional(),
  targetKey: z.string().trim().min(1).max(600).optional(),
  status: z.union([ReportAnnotationStatusSchema, z.literal("all")]).optional(),
});
export type ListReportAnnotationsQuery = z.infer<
  typeof ListReportAnnotationsQuerySchema
>;

/** POST /api/projects/:projectId/report-annotations 请求体 */
export const CreateReportAnnotationInputSchema = z.object({
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().trim().min(1).max(600),
  targetTitle: z.string().trim().max(240).optional(),
  sourceTaskId: z.string().trim().min(1).max(120).nullable().optional(),
  kind: ReportAnnotationKindSchema.optional().default("issue"),
  anchor: ReportAnnotationAnchorSchema.optional().default({}),
  commentMd: z.string().trim().min(1).max(4000),
  authorName: z.string().trim().min(1).max(80).optional(),
});
export type CreateReportAnnotationInput = z.infer<
  typeof CreateReportAnnotationInputSchema
>;

/** PATCH /api/projects/:projectId/report-annotations/:annotationId 请求体 */
export const UpdateReportAnnotationInputSchema = z
  .object({
    kind: ReportAnnotationKindSchema.optional(),
    status: ReportAnnotationStatusSchema.optional(),
    commentMd: z.string().trim().min(1).max(4000).optional(),
    anchor: ReportAnnotationAnchorSchema.optional(),
  })
  .refine(
    (v) =>
      v.kind !== undefined ||
      v.status !== undefined ||
      v.commentMd !== undefined ||
      v.anchor !== undefined,
    { message: "至少需要提供一个待更新字段" },
  );
export type UpdateReportAnnotationInput = z.infer<
  typeof UpdateReportAnnotationInputSchema
>;

/** POST /api/projects/:projectId/report-annotations/convert 请求体 */
export const ConvertReportAnnotationsInputSchema = z.object({
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().trim().min(1).max(600),
  targetTitle: z.string().trim().max(240).optional(),
  sourceTaskId: z.string().trim().min(1).max(120).nullable().optional(),
  annotationIds: z.array(z.string().trim().min(1)).max(100).optional(),
  splitStrategy: ReportAnnotationSplitStrategySchema.optional().default("auto"),
  producerNote: z.string().trim().max(2000).optional().default(""),
});
export type ConvertReportAnnotationsInput = z.infer<
  typeof ConvertReportAnnotationsInputSchema
>;

/** GET /api/projects/:projectId/report-annotations 响应 */
export const ReportAnnotationsResponseSchema = z.object({
  annotations: z.array(ReportAnnotationSchema),
  conversions: z.array(ReportAnnotationConversionSchema),
});
export type ReportAnnotationsResponse = z.infer<
  typeof ReportAnnotationsResponseSchema
>;

/** 单个报告/文档批注计数 */
export const ReportAnnotationCountEntrySchema = z.object({
  targetKind: ReportAnnotationTargetKindSchema,
  targetKey: z.string().min(1),
  openCount: z.number().int().nonnegative(),
  convertedCount: z.number().int().nonnegative(),
  resolvedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
});
export type ReportAnnotationCountEntry = z.infer<
  typeof ReportAnnotationCountEntrySchema
>;

/** GET /api/projects/:projectId/report-annotations/counts 响应 */
export const ReportAnnotationCountsResponseSchema = z.object({
  counts: z.array(ReportAnnotationCountEntrySchema),
});
export type ReportAnnotationCountsResponse = z.infer<
  typeof ReportAnnotationCountsResponseSchema
>;

/** POST /api/projects/:projectId/report-annotations/convert 响应 */
export const ConvertReportAnnotationsResponseSchema = z.object({
  conversion: ReportAnnotationConversionSchema,
  updatedAnnotations: z.array(ReportAnnotationSchema),
  dispatchMessageId: z.string().min(1),
  receipt: z.object({
    messageId: z.string().min(1),
    routeTarget: z.enum(["fast_command", "explore", "coordinator"]),
    lane: z.string(),
    reason: z.string(),
  }),
});
export type ConvertReportAnnotationsResponse = z.infer<
  typeof ConvertReportAnnotationsResponseSchema
>;

const ANNOTATION_KIND_LABELS: Readonly<Record<ReportAnnotationKind, string>> = {
  issue: "问题待改",
  suggestion: "优化建议",
  question: "疑问核实",
  followup: "延伸任务",
};

const SPLIT_STRATEGY_DIRECTIVES: Readonly<
  Record<ReportAnnotationSplitStrategy, string>
> = {
  auto: "请总控结合各条批注的职责边界与依赖关系智能判断拆分：主题独立时拆分为多个并行或串行工单，高度耦合时合并为 1 个工单，也可并入仍在跑的相关工单。",
  single:
    "制作人偏好合并处理：请将以下全部批注意见合并为 1 个独立任务（或单次返工工单）集中交付。",
  multiple:
    "制作人偏好按事项拆分为多个独立并行任务：请总控根据批注主题拆分成多个独立工单分别派发给对应任务活动 Worker。",
};

export interface CompileReportAnnotationsInput {
  targetKind: ReportAnnotationTargetKind;
  targetKey: string;
  targetTitle: string;
  sourceTaskId?: string | null;
  splitStrategy: ReportAnnotationSplitStrategy;
  producerNote?: string;
  annotations: ReadonlyArray<{
    id: string;
    kind: ReportAnnotationKind;
    commentMd: string;
    anchor?: ReportAnnotationAnchor;
  }>;
}

/**
 * 将一组报告批注编译为直达总控调度器的结构化权威需求文本。
 * 严格保留制作人批注逐字原文与定位上下文，不输出代码块、架构拓扑或越界方案指令。
 */
export function compileReportAnnotationsForCoordinator(
  input: CompileReportAnnotationsInput,
): string {
  const title = input.targetTitle.trim() || input.targetKey;
  const sourceDesc =
    input.targetKind === "task_report"
      ? `任务报告《${title}》（任务 ID：${input.targetKey}）`
      : input.targetKind === "explore_plan"
        ? `创意报告《${title}》（方案 ID：${input.targetKey}）`
        : `报告/文档《${title}》（路径：${input.targetKey}${
            input.sourceTaskId ? `，来源任务：${input.sourceTaskId}` : ""
          }）`;

  const lines: string[] = [
    `【报告批注转任务】针对 ${sourceDesc}`,
    `调度偏好：${SPLIT_STRATEGY_DIRECTIVES[input.splitStrategy]}`,
    `执行边界：请忠实保留下方制作人批注原文并派发工单，具体技术方案由各下游 Worker 自主设计。`,
    "",
    `批注诉求清单（共 ${input.annotations.length} 条）：`,
  ];

  input.annotations.forEach((ann, index) => {
    const kindLabel = ANNOTATION_KIND_LABELS[ann.kind] ?? ann.kind;
    const sectionPart = ann.anchor?.sectionLabel?.trim()
      ? ` · 定位区块：${ann.anchor.sectionLabel.trim()}`
      : ann.anchor?.sectionKey?.trim()
        ? ` · 定位区块：${ann.anchor.sectionKey.trim()}`
        : "";
    lines.push(`${index + 1}. [${kindLabel}${sectionPart}]`);
    if (ann.anchor?.quoteText?.trim()) {
      lines.push(`   原文引用：「${ann.anchor.quoteText.trim()}」`);
    }
    lines.push(`   制作人批注：${ann.commentMd.trim()}`);
  });

  if (input.producerNote?.trim()) {
    lines.push("", `制作人补充说明：${input.producerNote.trim()}`);
  }

  return lines.join("\n");
}
