import { z } from "zod";
import {
  MemberUsageSourceSchema,
  RuntimeModelTierSchema,
} from "./member-runtime-policy.js";
import {
  ALL_ORG_PROJECT_PERMISSIONS,
  BotTurnReadScopeTierSchema,
  BotTurnStatusSchema,
  makeOrgPermissionsMap,
  type OrgProjectPermission,
  type OrgProjectPermissionsMap,
} from "./org-primitives.js";

export {
  BotTurnReadScopeTierSchema,
  BotTurnStatusSchema,
  DEFAULT_ORG_GUARDRAIL_CONFIG,
  OrgGuardrailConfigSchema,
  normalizeOrgGuardrailConfig,
  type BotTurnReadScopeTier,
  type BotTurnStatus,
  type OrgGuardrailConfig,
} from "./org-primitives.js";

// ==================== Pure Anti-Loop / Courtesy Filters ====================

export function isNoReplyResponse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return /^NO_REPLY$/i.test(trimmed);
}

const ACK_ONLY_PHRASES = new Set([
  "no_reply",
  "收到",
  "好的",
  "好",
  "明白",
  "知道了",
  "了解",
  "谢谢",
  "感谢",
  "感谢配合",
  "辛苦了",
  "ok",
  "okay",
  "thanks",
  "thank you",
  "got it",
  "roger",
  "noted",
  "ack",
  "acknowledged",
  "+1",
  "👍",
]);

export function isBotAckOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.length > 32) return false;
  if (
    trimmed.includes("@") ||
    /item:/i.test(trimmed) ||
    trimmed.includes("?") ||
    trimmed.includes("？")
  ) {
    return false;
  }
  const normalized = trimmed
    .toLowerCase()
    .replace(/[。.!！,，;；:：~～\s]+$/g, "")
    .replace(/^[。.!！,，;；:：~～\s]+/g, "")
    .replace(/\s+/g, " ");
  if (ACK_ONLY_PHRASES.has(normalized)) return true;
  const parts = normalized
    .split(/[。.!！,，;；:：~～\s]+/)
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => ACK_ONLY_PHRASES.has(p));
}

// ==================== 5-Scenario Reply Policy & Greeting Guard ====================

export const BotReplyPolicySchema = z.enum([
  "mandatory_reply",
  "optional_no_reply",
]);
export type BotReplyPolicy = z.infer<typeof BotReplyPolicySchema>;

export const BotReplyScenarioSchema = z.enum([
  "human_direct_dm",
  "human_group_mention",
  "group_unmentioned",
  "agent_internal",
  "system_event",
]);
export type BotReplyScenario = z.infer<typeof BotReplyScenarioSchema>;

export interface ResolveBotReplyPolicyInput {
  authorKind?: "human" | "bot" | "agent" | "system" | string | null;
  threadKind?: "dm" | "home" | "group" | "channel" | string | null;
  msgType?: string | null;
  mentionedMemberIds?: ReadonlyArray<string> | null;
  targetMemberId?: string | null;
  isExplicitlyMentioned?: boolean;
}

export interface ResolveBotReplyPolicyResult {
  scenario: BotReplyScenario;
  replyPolicy: BotReplyPolicy;
  allowNoReply: boolean;
  allowSuppressAck: boolean;
}

/**
 * Resolves the canonical 5-scenario reply policy governing `NO_REPLY`
 * allowance and `suppress_ack` exemption.
 */
export function resolveBotReplyPolicy(
  input: ResolveBotReplyPolicyInput,
): ResolveBotReplyPolicyResult {
  const author = (input.authorKind ?? "").trim().toLowerCase();
  const thread = (input.threadKind ?? "").trim().toLowerCase();
  const msgType = (input.msgType ?? "").trim().toLowerCase();

  if (author === "system" || msgType === "status") {
    return {
      scenario: "system_event",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    };
  }
  if (author === "bot" || author === "agent") {
    return {
      scenario: "agent_internal",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    };
  }
  if (author === "human") {
    if (thread === "dm" || thread === "home") {
      return {
        scenario: "human_direct_dm",
        replyPolicy: "mandatory_reply",
        allowNoReply: false,
        allowSuppressAck: false,
      };
    }
    const mentioned =
      input.isExplicitlyMentioned === true ||
      Boolean(
        input.targetMemberId &&
          input.mentionedMemberIds?.includes(input.targetMemberId),
      );
    if (mentioned) {
      return {
        scenario: "human_group_mention",
        replyPolicy: "mandatory_reply",
        allowNoReply: false,
        allowSuppressAck: false,
      };
    }
    return {
      scenario: "group_unmentioned",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    };
  }
  return {
    scenario: "system_event",
    replyPolicy: "optional_no_reply",
    allowNoReply: true,
    allowSuppressAck: true,
  };
}

const GREETING_SMALLTALK_PHRASES = new Set([
  "你好",
  "你好呀",
  "你好啊",
  "您好",
  "嗨",
  "嗨呀",
  "嘿",
  "哈喽",
  "在吗",
  "在么",
  "在不在",
  "早上好",
  "早安",
  "上午好",
  "中午好",
  "下午好",
  "晚上好",
  "晚安",
  "谢谢",
  "谢谢你",
  "感谢",
  "多谢",
  "辛苦了",
  "好的",
  "好",
  "收到",
  "明白",
  "了解",
  "知道了",
  "拜拜",
  "再见",
  "hi",
  "hello",
  "hey",
  "yo",
  "hola",
  "gm",
  "gn",
  "good morning",
  "good afternoon",
  "good evening",
  "good night",
  "thanks",
  "thank you",
  "thx",
  "ok",
  "okay",
  "got it",
  "bye",
  "how are you",
]);

const SMALLTALK_DISQUALIFY_RE =
  /@|item:|WI-\d+|https?:\/\/|[A-Za-z]:\\|\/[A-Za-z0-9._-]+\/|\b\w+\.(?:ts|tsx|js|jsx|cs|json|md|sql|py|png|jpg)\b|修改|实现|重构|修复|开发|新增|删除|总结|分析|查看|帮我|请帮|设计|创建|派单|执行|部署|打包|测试|报错|\b(?:fix|implement|refactor|edit|modify|create|delete|analyze|summary|summarize|build|deploy|run)\b/i;

/**
 * Detects concise CN/EN greetings and smalltalk that must NOT materialize a
 * `supervisor_missions(status='open')` row before actionable intent appears.
 */
export function isGreetingOrSmalltalkMessage(
  text: string | null | undefined,
): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (SMALLTALK_DISQUALIFY_RE.test(trimmed)) return false;

  const normalized = trimmed
    .toLowerCase()
    .replace(/^[。.!！,，;；:：?？~～\s]+/g, "")
    .replace(/[。.!！,，;；:：?？~～\s]+$/g, "")
    .replace(/\s+/g, " ");
  if (!normalized || normalized.length > 16) return false;
  if (GREETING_SMALLTALK_PHRASES.has(normalized)) return true;

  const parts = normalized
    .split(/[。.!！,，;；:：?？~～\s]+/)
    .filter(Boolean);
  return (
    parts.length > 0 &&
    parts.length <= 2 &&
    parts.every((p) => GREETING_SMALLTALK_PHRASES.has(p))
  );
}

// ==================== Bot Effective Permission Intersection ====================

export const BotAutonomyLevelSchema = z.enum([
  "read_only",
  "confirm_every_step",
  "key_decisions",
  "full_auto",
]);
export type BotAutonomyLevel = z.infer<typeof BotAutonomyLevelSchema>;

/** Permissions a bot member can NEVER hold regardless of template or override. */
export const BOT_HARD_FORBIDDEN_PERMISSIONS: ReadonlyArray<OrgProjectPermission> = [
  "manage_org",
  "edit_charter",
  "budget",
  "approve_gate",
  "memory_admin",
  "template_manage",
];

/** Default permission maps for the 4 built-in system archetypes (`director` and `manager` grant `create_group`). */
export const SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS: Readonly<
  Record<"director" | "manager" | "specialist" | "observer", OrgProjectPermissionsMap>
> = {
  director: makeOrgPermissionsMap({
    message: true,
    create_group: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    template_use: true,
  }),
  manager: makeOrgPermissionsMap({
    message: true,
    create_group: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    template_use: true,
  }),
  specialist: makeOrgPermissionsMap({
    message: true,
    edit_items: true,
    claim: true,
    dispatch: true,
    template_use: true,
  }),
  observer: makeOrgPermissionsMap({
    message: true,
  }),
};

const BOT_HARD_FORBIDDEN_SET = new Set<OrgProjectPermission>(BOT_HARD_FORBIDDEN_PERMISSIONS);

export interface EvaluateBotEffectivePermissionsInput {
  botAcl?: Partial<OrgProjectPermissionsMap> | null;
  archetypeCeiling?: Partial<OrgProjectPermissionsMap> | null;
  autonomy?: BotAutonomyLevel | null;
  requesterEffective?: Partial<OrgProjectPermissionsMap> | null;
}

export interface EvaluateBotEffectivePermissionsResult {
  effective: OrgProjectPermissionsMap;
  restrictedByRequester: OrgProjectPermission[];
}

export function evaluateBotEffectivePermissions(
  input: EvaluateBotEffectivePermissionsInput,
): EvaluateBotEffectivePermissionsResult {
  let map = makeOrgPermissionsMap(input.botAcl ?? {});

  // Intersect with archetype ceiling when provided
  if (input.archetypeCeiling && Object.keys(input.archetypeCeiling).length > 0) {
    const ceiling = makeOrgPermissionsMap(input.archetypeCeiling);
    for (const key of ALL_ORG_PROJECT_PERMISSIONS) {
      map[key] = Boolean(map[key]) && Boolean(ceiling[key]);
    }
  }

  // Apply autonomy ceiling (read_only strips scheduling, assignment, merge approval, and group creation)
  const autonomy = input.autonomy ?? "key_decisions";
  if (autonomy === "read_only") {
    map.create_group = false;
    map.assign = false;
    map.plan_schedule = false;
    map.manage_timeline = false;
    map.approve_merge = false;
  } else if (autonomy === "confirm_every_step" || autonomy === "key_decisions") {
    map.approve_merge = false;
  }

  // Strip hard-forbidden bot permissions
  for (const perm of BOT_HARD_FORBIDDEN_SET) {
    map[perm] = false;
  }

  // Confused-deputy prevention: min(bot, requester)
  const restrictedByRequester: OrgProjectPermission[] = [];
  if (input.requesterEffective) {
    const reqMap = makeOrgPermissionsMap(input.requesterEffective);
    for (const key of ALL_ORG_PROJECT_PERMISSIONS) {
      if (map[key] && !reqMap[key]) {
        restrictedByRequester.push(key);
        map[key] = false;
      }
    }
  }

  return { effective: map, restrictedByRequester };
}

// ==================== gsorg Tool Surface Constants ====================

export const GSORG_READ_R0_TOOLS: ReadonlyArray<string> = [
  "org_members",
  "org_item_list",
  "org_item_show",
  "org_thread_read",
  "org_inbox",
  "org_ticket_status",
  "org_report_read",
  "org_explore_read",
  "org_model_pool",
];

export const GSORG_READ_R1_TOOLS: ReadonlyArray<string> = [
  "org_read_doc",
  "org_read_artifact",
];

export const GSORG_READ_R2_TOOLS: ReadonlyArray<string> = [
  "org_read_diff_summary",
];

export const GSORG_COORD_TOOLS: ReadonlyArray<string> = [
  "org_send",
  "org_reply",
  "org_ask_human",
  "org_item_add",
  "org_item_set",
  "org_item_comment",
  "org_item_link",
  "org_record_decision",
  "org_item_done",
  "org_item_cancel",
  "org_route_ticket",
  "org_explore",
  "org_retry_ticket",
  "org_stop_ticket",
  "org_message_ticket",
  "org_create_group",
  "org_conclude_group",
  "org_propose_member",
];

export const ALL_GSORG_TOOL_NAMES: ReadonlyArray<string> = [
  ...GSORG_READ_R0_TOOLS,
  ...GSORG_READ_R1_TOOLS,
  ...GSORG_READ_R2_TOOLS,
  ...GSORG_COORD_TOOLS,
];

/**
 * First-class work-item review & lineage bot tools (Wave B-1 schema contract).
 * Opted in via `includeWorkItemReviewTools: true` or `ALL_GSORG_TOOL_NAMES_WITH_REVIEW`
 * so Wave B-2 can register them in `BOT_TOOLS` atomically without breaking prompt↔MCP parity.
 */
export const GSORG_WORK_ITEM_REVIEW_TOOLS: ReadonlyArray<string> = [
  "org_update_work_item",
  "org_submit_work_item_for_review",
  "org_complete_work_item",
];

export const ALL_GSORG_TOOL_NAMES_WITH_REVIEW: ReadonlyArray<string> = [
  ...ALL_GSORG_TOOL_NAMES,
  ...GSORG_WORK_ITEM_REVIEW_TOOLS,
];

export interface GsorgToolFilterOptions {
  autonomy?: BotAutonomyLevel | null;
  permissions?: Partial<OrgProjectPermissionsMap> | null;
  /** Explicit create_group capability override; falls back to permissions.create_group when omitted. */
  canCreateGroup?: boolean;
  /** Opt in to the 3 Wave B work-item review & lineage tools (28 / 30 / 31 tools). */
  includeWorkItemReviewTools?: boolean;
}

export function getAllowedGsorgToolNames(
  readScopeTier: "R0" | "R1" | "R2",
  options?: GsorgToolFilterOptions,
): string[] {
  const out = [...GSORG_READ_R0_TOOLS];
  if (readScopeTier === "R1" || readScopeTier === "R2") {
    out.push(...GSORG_READ_R1_TOOLS);
  }
  if (readScopeTier === "R2") {
    out.push(...GSORG_READ_R2_TOOLS);
  }
  const isReadOnly = options?.autonomy === "read_only";
  const explicitCreateGroup =
    typeof options?.canCreateGroup === "boolean"
      ? options.canCreateGroup
      : typeof options?.permissions?.create_group === "boolean"
        ? options.permissions.create_group
        : undefined;
  const allowGroupTools = !isReadOnly && explicitCreateGroup !== false;
  for (const tool of GSORG_COORD_TOOLS) {
    if (!allowGroupTools && (tool === "org_create_group" || tool === "org_conclude_group")) {
      continue;
    }
    out.push(tool);
  }
  if (options?.includeWorkItemReviewTools === true) {
    out.push(...GSORG_WORK_ITEM_REVIEW_TOOLS);
  }
  return out;
}

// ==================== Bot Turn Replay Schemas ====================

export const BotTurnTriggerKindSchema = z.enum([
  "message",
  "work_item",
  "ticket_result",
  "checkback",
  "digest",
  "manual",
  "system",
]);
export type BotTurnTriggerKind = z.infer<typeof BotTurnTriggerKindSchema>;

export const BotTurnOutcomeSchema = z.enum([
  "pending",
  "acted",
  "no_reply",
  "held",
  "failed",
  "canceled",
  "empty_turn",
]);
export type BotTurnOutcome = z.infer<typeof BotTurnOutcomeSchema>;

export const BotTurnContextRefSchema = z.object({
  kind: z.string().min(1),
  id: z.string().min(1),
  label: z.string().optional(),
});
export type BotTurnContextRef = z.infer<typeof BotTurnContextRefSchema>;

export const BotTurnActionRecordSchema = z.object({
  seq: z.number().int().nonnegative(),
  toolName: z.string().min(1),
  argsSummary: z.string().default(""),
  ok: z.boolean(),
  resultSummary: z.string().default(""),
  errorCode: z.string().optional(),
  durationMs: z.number().nonnegative().default(0),
  ts: z.number().int().nonnegative(),
});
export type BotTurnActionRecord = z.infer<typeof BotTurnActionRecordSchema>;

export const BotTurnSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  memberDisplayName: z.string().optional(),
  triggerKind: BotTurnTriggerKindSchema,
  triggerMessageId: z.string().nullable().default(null),
  triggerDeliveryId: z.string().nullable().default(null),
  triggerItemId: z.string().nullable().default(null),
  triggerTicketId: z.string().nullable().default(null),
  threadId: z.string().nullable().default(null),
  onBehalfOfMemberId: z.string().nullable().default(null),
  onBehalfOfDisplayName: z.string().optional(),
  onBehalfOfUserId: z.string().nullable().default(null),
  idempotencyKey: z.string().nullable().default(null),
  hopCount: z.number().int().nonnegative().default(0),
  status: BotTurnStatusSchema,
  outcome: BotTurnOutcomeSchema,
  heldReason: z.string().nullable().default(null),
  providerId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  modelEffort: z.string().nullable().default(null),
  driverName: z.string().nullable().default(null),
  readScopeTier: BotTurnReadScopeTierSchema.default("R0"),
  inputSnapshot: z.record(z.unknown()).default({}),
  contextRefs: z.array(BotTurnContextRefSchema).default([]),
  actions: z.array(BotTurnActionRecordSchema).default([]),
  outputText: z.string().default(""),
  errorMessage: z.string().nullable().default(null),
  inputTokens: z.number().int().nonnegative().default(0),
  cachedInputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  totalTokens: z.number().int().nonnegative().default(0),
  estimatedCostUsd: z.number().nonnegative().default(0),
  usageSource: MemberUsageSourceSchema.default("estimated"),
  modelTier: RuntimeModelTierSchema.nullable().default(null),
  missionId: z.string().nullable().default(null),
  warmSessionReused: z.boolean().default(false),
  toolCallCount: z.number().int().nonnegative().default(0),
  durationMs: z.number().nonnegative().default(0),
  startedAt: z.number().int().nullable().default(null),
  endedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
type BotTurnTelemetryKeys =
  | "cachedInputTokens"
  | "usageSource"
  | "modelTier"
  | "missionId"
  | "warmSessionReused";
/** Backward-compatible BotTurn type keeping Phase 2 telemetry fields optional on literals while BotTurnSchema.parse populates defaults. */
export type BotTurn = Omit<z.infer<typeof BotTurnSchema>, BotTurnTelemetryKeys> &
  Partial<Pick<z.infer<typeof BotTurnSchema>, BotTurnTelemetryKeys>>;

// ==================== Member Proposal Schemas ====================

export const OrgMemberProposalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "canceled",
]);
export type OrgMemberProposalStatus = z.infer<typeof OrgMemberProposalStatusSchema>;

export const OrgMemberProposalSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  projectName: z.string().optional(),
  proposedByMemberId: z.string().nullable().default(null),
  proposedByDisplayName: z.string().optional(),
  proposedByTurnId: z.string().nullable().default(null),
  kind: z.enum(["human", "bot"]).default("bot"),
  templateIdOrSlug: z.string().nullable().default(null),
  archetypeId: z.string().nullable().default(null),
  displayName: z.string().min(1),
  title: z.string().default(""),
  orgRole: z.string().default("member"),
  purposeMd: z.string().default(""),
  reportsToMemberId: z.string().nullable().default(null),
  readScope: z.record(z.unknown()).default({}),
  permissions: z.record(z.boolean()).default({}),
  budget: z.record(z.unknown()).default({}),
  status: OrgMemberProposalStatusSchema.default("pending"),
  decisionNote: z.string().nullable().default(null),
  decidedByUserId: z.string().nullable().default(null),
  decidedByMemberId: z.string().nullable().default(null),
  decidedAt: z.number().int().nullable().default(null),
  createdMemberId: z.string().nullable().default(null),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type OrgMemberProposal = z.infer<typeof OrgMemberProposalSchema>;

export const CreateOrgMemberProposalInputSchema = z.object({
  kind: z.enum(["human", "bot"]).default("bot"),
  templateIdOrSlug: z.string().trim().min(1).max(120).nullable().optional(),
  archetypeId: z.string().trim().min(1).max(80).nullable().optional(),
  displayName: z.string().trim().min(1).max(80),
  title: z.string().trim().max(80).default(""),
  orgRole: z.string().trim().min(1).max(40).default("member"),
  purposeMd: z.string().max(4000).default(""),
  reportsToMemberId: z.string().trim().min(1).nullable().optional(),
  readScope: z.record(z.unknown()).optional(),
  permissions: z.record(z.boolean()).optional(),
  budget: z.record(z.unknown()).optional(),
});
export type CreateOrgMemberProposalInput = z.infer<typeof CreateOrgMemberProposalInputSchema>;

export const DecideOrgMemberProposalInputSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().max(1000).optional(),
});
export type DecideOrgMemberProposalInput = z.infer<typeof DecideOrgMemberProposalInputSchema>;

// ==================== Org Graph Schemas ====================

export const OrgGraphNodeSchema = z.object({
  memberId: z.string().min(1),
  slug: z.string().nullable().default(null),
  displayName: z.string().min(1),
  kind: z.enum(["human", "bot", "agent", "pipeline"]),
  orgRole: z.string().default("member"),
  title: z.string().default(""),
  reportsToMemberId: z.string().nullable().default(null),
  depth: z.number().int().nonnegative(),
  childrenIds: z.array(z.string()).default([]),
  botStatus: z.enum(["human", "idle", "running", "paused"]),
  pausedReason: z.string().nullable().default(null),
  readScopeTier: BotTurnReadScopeTierSchema.nullable().default(null),
  autonomy: BotAutonomyLevelSchema.nullable().default(null),
  activeWorkItemsCount: z.number().int().nonnegative().default(0),
  activeTicketsCount: z.number().int().nonnegative().default(0),
  todayTurns: z.number().int().nonnegative().default(0),
  todayTokens: z.number().int().nonnegative().default(0),
  todayCostUsd: z.number().nonnegative().default(0),
  dailyTurnsLimit: z.number().int().nonnegative().nullable().default(null),
  dailyTokensLimit: z.number().int().nonnegative().nullable().default(null),
  dailyUsdLimit: z.number().nonnegative().nullable().default(null),
  enabled: z.boolean().default(true),
  avatar: z.record(z.unknown()).default({}),
});
export type OrgGraphNode = z.infer<typeof OrgGraphNodeSchema>;

export const OrgGraphEdgeSchema = z.object({
  fromMemberId: z.string().min(1),
  toMemberId: z.string().min(1),
  kind: z.literal("reports_to"),
});
export type OrgGraphEdge = z.infer<typeof OrgGraphEdgeSchema>;

export const OrgGraphResponseSchema = z.object({
  projectId: z.string().min(1),
  orgMode: z.enum(["solo", "team"]),
  multiBotEnabled: z.boolean(),
  nodes: z.array(OrgGraphNodeSchema),
  edges: z.array(OrgGraphEdgeSchema),
  roots: z.array(z.string()),
  escalationPaths: z.record(z.string(), z.array(z.string())),
  limits: z.object({
    maxOrgDepth: z.number().int().positive(),
    maxBots: z.number().int().positive(),
    currentDepth: z.number().int().nonnegative(),
    currentBots: z.number().int().nonnegative(),
    dailyBudgetUsd: z.number().nonnegative().nullable(),
    allowR2CodeSummary: z.boolean(),
  }),
});
export type OrgGraphResponse = z.infer<typeof OrgGraphResponseSchema>;

// ==================== Guardrail Event & Cost Attribution Schemas ====================

export const OrgGuardrailEventSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().nullable().default(null),
  turnId: z.string().nullable().default(null),
  threadId: z.string().nullable().default(null),
  messageId: z.string().nullable().default(null),
  workItemId: z.string().nullable().default(null),
  guardrailCode: z.string().min(1),
  severity: z.enum(["info", "warning", "critical"]).default("warning"),
  summary: z.string().default(""),
  detail: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type OrgGuardrailEvent = z.infer<typeof OrgGuardrailEventSchema>;

export const OrgMemberCostAttributionSchema = z.object({
  memberId: z.string().min(1),
  displayName: z.string().min(1),
  kind: z.string().min(1),
  turnCount: z.number().int().nonnegative(),
  heldCount: z.number().int().nonnegative(),
  coordinationTokens: z.number().int().nonnegative(),
  coordinationCostUsd: z.number().nonnegative(),
  executionTokens: z.number().int().nonnegative(),
  executionCostUsd: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
});
export type OrgMemberCostAttribution = z.infer<typeof OrgMemberCostAttributionSchema>;

export const OrgItemCostAttributionSchema = z.object({
  itemId: z.string().min(1),
  itemNumber: z.number().int().positive(),
  title: z.string().min(1),
  status: z.string().min(1),
  turnCount: z.number().int().nonnegative(),
  coordinationTokens: z.number().int().nonnegative(),
  coordinationCostUsd: z.number().nonnegative(),
  executionTokens: z.number().int().nonnegative(),
  executionCostUsd: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
});
export type OrgItemCostAttribution = z.infer<typeof OrgItemCostAttributionSchema>;

export const OrgProjectCostSummarySchema = z.object({
  projectId: z.string().min(1),
  windowDays: z.number().int().positive(),
  sinceTs: z.number().int().nonnegative(),
  coordinationTurns: z.number().int().nonnegative(),
  heldTurns: z.number().int().nonnegative(),
  coordinationTokens: z.number().int().nonnegative(),
  coordinationCostUsd: z.number().nonnegative(),
  executionTokens: z.number().int().nonnegative(),
  executionCostUsd: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  overheadRatioPct: z.number().nonnegative(),
  dailyBudgetUsd: z.number().nonnegative().nullable(),
  byMember: z.array(OrgMemberCostAttributionSchema),
  byItem: z.array(OrgItemCostAttributionSchema),
  heldByReason: z.record(z.string(), z.number().int().nonnegative()),
});
export type OrgProjectCostSummary = z.infer<typeof OrgProjectCostSummarySchema>;
