import { z } from "zod";

/** 汇聚屏障模式：none（默认，仅按显式 dependsOn）/ snapshot_active（快照锁定当前活跃工单）/ drain_writes（动态排空活跃写工单） */
export const DependencyBarrierModeSchema = z.enum([
  "none",
  "snapshot_active",
  "drain_writes",
]);
export type DependencyBarrierMode = z.infer<typeof DependencyBarrierModeSchema>;

/** 汇聚屏障作用范围：write_tickets（默认，排除纯调研只读单）/ all_active（锁定全部活跃工单） */
export const DependencyBarrierScopeSchema = z.enum([
  "write_tickets",
  "all_active",
]);
export type DependencyBarrierScope = z.infer<typeof DependencyBarrierScopeSchema>;

/** 依赖满足条件：merged（合入主干）/ settled（终态即可）/ artifact_ready（产物就绪预留） */
export const DependencyConditionSchema = z.enum([
  "merged",
  "settled",
  "artifact_ready",
]);
export type DependencyCondition = z.infer<typeof DependencyConditionSchema>;

/** 上游前置异常传播策略：hold_and_ask（默认，暂停并弹 3 选 1 决策卡）/ fail_fast（级联终止）/ proceed_on_settled（终态放行） */
export const DependencyFailurePolicySchema = z.enum([
  "hold_and_ask",
  "fail_fast",
  "proceed_on_settled",
]);
export type DependencyFailurePolicy = z.infer<
  typeof DependencyFailurePolicySchema
>;

/** 依赖边当前状态 */
export const DependencyEdgeResolutionSchema = z.enum([
  "pending",
  "satisfied",
  "skipped",
  "failed",
]);
export type DependencyEdgeResolution = z.infer<
  typeof DependencyEdgeResolutionSchema
>;

/** 依赖异常决策卡 3 选 1 动作键 */
export const DependencyDecisionChoiceSchema = z.enum([
  "wait_fix",
  "skip_and_proceed",
  "cancel_ticket",
]);
export type DependencyDecisionChoice = z.infer<
  typeof DependencyDecisionChoiceSchema
>;

/** 工单结构化依赖配置 */
export const TicketDependencySpecSchema = z.object({
  barrier: DependencyBarrierModeSchema.default("none"),
  barrierScope: DependencyBarrierScopeSchema.default("write_tickets"),
  condition: DependencyConditionSchema.default("merged"),
  onFailure: DependencyFailurePolicySchema.default("hold_and_ask"),
  explicitNoWait: z.boolean().default(false),
  maxDrainDefers: z.number().int().min(0).max(50).default(5),
});
export type TicketDependencySpec = z.infer<typeof TicketDependencySpecSchema>;

export const DEFAULT_TICKET_DEPENDENCY_SPEC: TicketDependencySpec = {
  barrier: "none",
  barrierScope: "write_tickets",
  condition: "merged",
  onFailure: "hold_and_ask",
  explicitNoWait: false,
  maxDrainDefers: 5,
};

/** 依赖边结构 */
export const TicketDependencyEdgeSchema = z.object({
  ticketId: z.string().min(1),
  dependsOnTicketId: z.string().min(1),
  condition: DependencyConditionSchema.default("merged"),
  onFailure: DependencyFailurePolicySchema.default("hold_and_ask"),
  resolution: DependencyEdgeResolutionSchema.default("pending"),
  satisfiedAt: z.number().int().nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type TicketDependencyEdge = z.infer<typeof TicketDependencyEdgeSchema>;

/** 异常上游明细 */
export const DependencyBlockedUpstreamSchema = z.object({
  ticketId: z.string().min(1),
  title: z.string(),
  status: z.string().min(1),
  reason: z.string().optional(),
});
export type DependencyBlockedUpstream = z.infer<
  typeof DependencyBlockedUpstreamSchema
>;

/** 工单前置阻塞状态元数据 */
export const TicketDependencyBlockedStateSchema = z.object({
  abnormalUpstreams: z.array(DependencyBlockedUpstreamSchema),
  waitingForFix: z.boolean().default(false),
  signature: z.string().optional(),
  updatedAt: z.number().int(),
});
export type TicketDependencyBlockedState = z.infer<
  typeof TicketDependencyBlockedStateSchema
>;

/** 单个前置依赖进度项 */
export const TicketDependencyProgressItemSchema = z.object({
  ticketId: z.string().min(1),
  title: z.string(),
  status: z.string().min(1),
  resolution: DependencyEdgeResolutionSchema,
  condition: DependencyConditionSchema.default("merged"),
  onFailure: DependencyFailurePolicySchema.default("hold_and_ask"),
});
export type TicketDependencyProgressItem = z.infer<
  typeof TicketDependencyProgressItemSchema
>;

/** 工单前置依赖汇总进度 */
export const TicketDependencyProgressSchema = z.object({
  total: z.number().int().nonnegative(),
  satisfied: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  items: z.array(TicketDependencyProgressItemSchema).default([]),
});
export type TicketDependencyProgress = z.infer<
  typeof TicketDependencyProgressSchema
>;

/** 动态更新工单前置依赖请求体（HTTP PATCH 与内部共用） */
export const UpdateTicketDependenciesRequestSchema = z.object({
  addDependsOn: z.array(z.string().trim().min(1)).max(50).optional(),
  removeDependsOn: z.array(z.string().trim().min(1)).max(50).optional(),
  detachBarrier: z.boolean().optional(),
  barrier: DependencyBarrierModeSchema.optional(),
  barrierScope: DependencyBarrierScopeSchema.optional(),
  onFailure: DependencyFailurePolicySchema.optional(),
  condition: DependencyConditionSchema.optional(),
  reason: z.string().trim().max(500).optional(),
});
export type UpdateTicketDependenciesRequest = z.infer<
  typeof UpdateTicketDependenciesRequestSchema
>;

/** 强制放行前置依赖请求体 */
export const ForceReleaseDependenciesRequestSchema = z.object({
  skipTicketIds: z.array(z.string().trim().min(1)).max(50).optional(),
  detachBarrier: z.boolean().default(true),
  reason: z.string().trim().max(500).optional(),
});
export type ForceReleaseDependenciesRequest = z.infer<
  typeof ForceReleaseDependenciesRequestSchema
>;

/** 依赖意图审计违规码 */
export const DependencyIntentViolationCodeSchema = z.enum([
  "sequencing_intent_unbound",
  "referenced_ticket_unbound",
  "irreversible_release_unbound",
]);
export type DependencyIntentViolationCode = z.infer<
  typeof DependencyIntentViolationCodeSchema
>;

export const DependencyIntentViolationSchema = z.object({
  code: DependencyIntentViolationCodeSchema,
  matchedText: z.string().min(1),
  reason: z.string().min(1),
});
export type DependencyIntentViolation = z.infer<
  typeof DependencyIntentViolationSchema
>;

export interface DependencyIntentAuditInput {
  producerTexts: string[];
  title: string;
  mandate: string;
  replyText?: string | null;
  resolvedDependsOn: string[];
  barrier: DependencyBarrierMode;
  explicitNoWait: boolean;
  isParallelResearch: boolean;
  activeWritableTickets: Array<{
    id: string;
    title: string;
    isResearch: boolean;
  }>;
  batchAcceptCount: number;
}

export interface DependencyIntentAuditResult {
  allowed: boolean;
  violations: DependencyIntentViolation[];
  missingTicketIds: string[];
}

/** 注入总控与全局总控提示词的依赖调度规则（严格符合角色边界，不含技术方案或拓扑链） */
export const DEPENDENCY_SCHEDULING_PROMPT_RULES: ReadonlyArray<string> = [
  "仅当新任务存在前置完成依赖或发版汇聚要求时，必须在结构化参数中声明 `dependsOn`、`dependsOnKeys` 或 `dependencySpec.barrier`；严禁只在 mandate 或 replyText 中口头承诺等待而留空依赖参数。",
  "遇到「等当前所有/进行中任务完成后再发版、提交或部署」时，优先设置 `dependencySpec: { barrier: 'snapshot_active', barrierScope: 'write_tickets' }`，由引擎原子锁定当前活跃写工单（自动排除纯调研只读单）。",
  "同一次 `coord_route` / `global_coord_route` 批量拆解存在先后顺序的多个任务时，请为前置任务填 `localKey` 并在后续任务填 `dependsOnKeys`，避免同批抢跑。",
  "若制作人明确指示「不用等现有任务、直接单独并行开跑」，请在对应决策传 `dependencySpec: { explicitNoWait: true }`。",
  "若需向尚未开始运行的等待中工单追加或移除前置依赖，请使用 `kind: 'update_deps'`（传 `ticketId`、`addDependsOn`、`removeDependsOn` 或 `detachBarrier`）。",
];

const SEQUENCING_WAIT_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:等|等待|待)(?:当前|现有|前面|所有|全部|这些|其他|其它|上述)[^。\n]{0,48}(?:做完|完成|合入|结束|跑完|收尾|就绪)[^。\n]{0,20}(?:再|后|才)/i,
  /(?:当前|现有|这些|全部|所有|上述)[^。\n]{0,24}(?:任务|工单)[^。\n]{0,16}(?:做完|完成|合入|结束|跑完)[^。\n]{0,12}(?:再|之后|以后|后)/i,
  /待[^。\n]{0,60}完成(?:并合入|合入)?后/i,
  /全部完成(?:并合入|合入)?(?:之后|以后|后)/i,
  /会在当前[^。\n]{0,48}(?:完成|合入|结束)后/i,
  /先[^。\n]{1,30}再(?:发布|发版|提交|部署|合并|推送|打包|验收)/i,
];

const EXPLICIT_NO_WAIT_RE =
  /(?:不用等|无需等|不必等|不要等|不需要等|直接单独|跳过等待|忽略前置|\bno\s+wait\b|\bdon'?t\s+wait\b)/i;

const IRREVERSIBLE_RELEASE_RE =
  /(?:发布(?:一个)?新版本|发新版|发版|发布正式版|提交到\s*github|推送到?\s*github|推远端|git\s*push|release\s+v?\d|发布安装包|publish\s+release)/i;

const WAIT_MERGE_CONTEXT_RE =
  /(?:等|等待|待|完成|合入|结束|之后|以后|后再|再执行|再发布|再提交|再启动|after|merged|wait)/i;

/**
 * 确定性依赖意图与结构化参数一致性审计器：
 * 防止总控在 mandate/replyText 中口头承诺等待前置却提交空 dependsOn 且 barrier='none'。
 */
export function auditDependencyIntent(
  input: DependencyIntentAuditInput,
): DependencyIntentAuditResult {
  if (
    input.isParallelResearch ||
    input.explicitNoWait ||
    input.barrier !== "none" ||
    input.resolvedDependsOn.length > 0
  ) {
    return { allowed: true, violations: [], missingTicketIds: [] };
  }

  const writableActive = input.activeWritableTickets.filter((t) => !t.isResearch);
  const producerJoined = input.producerTexts.join("\n").trim();
  const combinedTexts = [
    producerJoined,
    input.mandate.trim(),
    (input.replyText ?? "").trim(),
  ]
    .filter(Boolean)
    .join("\n");

  const violations: DependencyIntentViolation[] = [];
  const missingTicketIdSet = new Set<string>();

  // 若制作人或总控明确指示不用等待，放行
  const explicitNoWaitInText =
    EXPLICIT_NO_WAIT_RE.test(producerJoined) ||
    EXPLICIT_NO_WAIT_RE.test(input.mandate);

  // 规则 2：直接点名活跃工单 ID 且处于等待/合入语境
  if (!explicitNoWaitInText && input.activeWritableTickets.length > 0) {
    const activeById = new Map(
      input.activeWritableTickets.map((t) => [t.id.toLowerCase(), t]),
    );
    const idMatches = combinedTexts.match(/\btkt-[a-z0-9_-]{4,}\b/gi) ?? [];
    for (const rawId of idMatches) {
      const lower = rawId.toLowerCase();
      const matchedTicket = activeById.get(lower);
      if (!matchedTicket) continue;
      const idx = combinedTexts.toLowerCase().indexOf(lower);
      const contextSlice = combinedTexts.slice(
        Math.max(0, idx - 32),
        Math.min(combinedTexts.length, idx + rawId.length + 48),
      );
      if (WAIT_MERGE_CONTEXT_RE.test(contextSlice)) {
        missingTicketIdSet.add(matchedTicket.id);
      }
    }
    if (missingTicketIdSet.size > 0) {
      const missingList = Array.from(missingTicketIdSet);
      violations.push({
        code: "referenced_ticket_unbound",
        matchedText: missingList.join(", "),
        reason: `文本中引用了仍在推进的工单（${missingList.join("、")}）并带有等待/合入语义，但未绑定到 dependsOn`,
      });
    }
  }

  // 规则 1：强先后顺序/汇聚等待句式检查
  const hasParallelPeers =
    writableActive.length > 0 || input.batchAcceptCount > 1;
  if (!explicitNoWaitInText && hasParallelPeers) {
    for (const pat of SEQUENCING_WAIT_PATTERNS) {
      const m = pat.exec(combinedTexts);
      if (m) {
        violations.push({
          code: "sequencing_intent_unbound",
          matchedText: m[0].slice(0, 80),
          reason:
            "检测到明确的前置等待或汇聚顺序语义，但未设置 dependsOn、dependsOnKeys 或 dependencySpec.barrier='snapshot_active'",
        });
        break;
      }
    }
  }

  // 规则 3：不可逆发版/提交 GitHub 在存在活跃写工单时未绑定前置
  if (
    !explicitNoWaitInText &&
    writableActive.length > 0 &&
    IRREVERSIBLE_RELEASE_RE.test(`${input.title}\n${producerJoined}\n${input.mandate}`)
  ) {
    const match = IRREVERSIBLE_RELEASE_RE.exec(
      `${input.title}\n${producerJoined}\n${input.mandate}`,
    );
    violations.push({
      code: "irreversible_release_unbound",
      matchedText: match?.[0] ?? "发布/提交",
      reason: `当前项目仍有 ${writableActive.length} 个未完成写工单，不可逆发版/提交任务未绑定前置依赖或显式声明 explicitNoWait=true`,
    });
  }

  return {
    allowed: violations.length === 0,
    violations,
    missingTicketIds: Array.from(missingTicketIdSet),
  };
}

export function formatDependencyIntentRejection(
  result: DependencyIntentAuditResult,
): string {
  const detail = result.violations
    .map((v) => `[${v.code}] ${v.reason}（命中：「${v.matchedText}」）`)
    .join("; ");
  const missingHint =
    result.missingTicketIds.length > 0
      ? `；建议补齐 dependsOn: ${JSON.stringify(result.missingTicketIds)}`
      : "";
  return `DEPENDENCY_INTENT_UNBOUND: ${detail}${missingHint}。请补充 dependsOn / dependsOnKeys 或设置 dependencySpec: { barrier: "snapshot_active", barrierScope: "write_tickets" }（若制作人明确无需等待现有任务，请传 dependencySpec: { explicitNoWait: true }）后重试。`;
}
