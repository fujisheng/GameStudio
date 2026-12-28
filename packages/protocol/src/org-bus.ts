import { z } from "zod";
import { BotTurnStatusSchema } from "./org-primitives.js";

export const OrgThreadKindSchema = z.enum(["home", "channel", "dm", "item"]);
export type OrgThreadKind = z.infer<typeof OrgThreadKindSchema>;

export const OrgMessageTypeSchema = z.enum([
  "chat",
  "question",
  "answer",
  "assign",
  "handoff",
  "status",
  "report",
  "escalation",
  "decision",
  "system",
]);
export type OrgMessageType = z.infer<typeof OrgMessageTypeSchema>;

export const OrgDeliveryReasonSchema = z.enum([
  "direct",
  "mention",
  "role_mention",
  "all_mention",
  "thread_participant",
  "reply",
  "escalation",
  "digest",
]);
export type OrgDeliveryReason = z.infer<typeof OrgDeliveryReasonSchema>;

/**
 * Canonical 7 delivery reasons counted toward user inbox unread badge totals
 * (excludes passive `thread_participant`). Phase 2 unifies WS (`countUnreadMentionsForUser`)
 * and HTTP (`listUserInboxDeliveries`) onto this single constant.
 */
export const INBOX_UNREAD_REASONS = [
  "mention",
  "role_mention",
  "all_mention",
  "direct",
  "reply",
  "escalation",
  "digest",
] as const satisfies ReadonlyArray<OrgDeliveryReason>;
export type InboxUnreadReason = (typeof INBOX_UNREAD_REASONS)[number];

export const OrgDeliveryStatusSchema = z.enum([
  "unread",
  "read",
  "acted",
  "dismissed",
  "held",
]);
export type OrgDeliveryStatus = z.infer<typeof OrgDeliveryStatusSchema>;

/**
 * 群聊线程设置。
 * - `mentionOnly`: 为 true 时，群聊（channel）中未被显式 @ 提及的 Bot 不会产生投递（delivery）或被唤醒。
 *   向后兼容默认值为 `false`（旧线程及未传 settings 的创建请求保持原有行为）；
 *   UI v3 新建群聊弹窗默认显式传入 `{ mentionOnly: true }`。
 */
export const OrgThreadSettingsSchema = z.object({
  mentionOnly: z.boolean().default(false),
});
export type OrgThreadSettings = z.infer<typeof OrgThreadSettingsSchema>;

export const DEFAULT_ORG_THREAD_SETTINGS: OrgThreadSettings =
  OrgThreadSettingsSchema.parse({});

export const OrgThreadSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  kind: OrgThreadKindSchema,
  title: z.string().default(""),
  description: z.string().optional(),
  settings: OrgThreadSettingsSchema.optional(),
  ownerMemberId: z.string().nullable().default(null),
  workItemId: z.string().nullable().default(null),
  isPrivate: z.boolean().default(false),
  participants: z.array(z.string()).default([]),
  version: z.number().int().positive().default(1),
  createdByMemberId: z.string().nullable().default(null),
  archivedAt: z.number().int().nonnegative().nullable().optional(),
  activeTurnStatus: BotTurnStatusSchema.nullable().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  lastMessagePreview: z.string().nullable().optional(),
  unreadCount: z.number().int().nonnegative().optional(),
});
export type OrgThread = z.infer<typeof OrgThreadSchema>;

export const OrgMessageSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  msgType: OrgMessageTypeSchema,
  authorMemberId: z.string().nullable().default(null),
  authorUserId: z.string().nullable().default(null),
  authorDisplayName: z.string().optional(),
  authorKind: z.enum(["human", "bot", "agent", "pipeline"]).optional(),
  replyToMessageId: z.string().nullable().default(null),
  workItemId: z.string().nullable().default(null),
  subject: z.string().default(""),
  bodyMd: z.string().default(""),
  payload: z.record(z.unknown()).default({}),
  hopCount: z.number().int().nonnegative().default(0),
  idempotencyKey: z.string().nullable().default(null),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
});
export type OrgMessage = z.infer<typeof OrgMessageSchema>;

export const OrgDeliverySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  messageId: z.string().min(1),
  recipientMemberId: z.string().min(1),
  recipientUserId: z.string().nullable().default(null),
  reason: OrgDeliveryReasonSchema,
  wakeRequested: z.boolean().default(false),
  status: OrgDeliveryStatusSchema.default("unread"),
  heldReason: z.string().nullable().default(null),
  readAt: z.number().int().nullable().default(null),
  actedAt: z.number().int().nullable().default(null),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type OrgDelivery = z.infer<typeof OrgDeliverySchema>;

export const OrgMentionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  messageId: z.string().min(1),
  mentionKind: z.enum(["member", "role", "template", "all"]),
  mentionKey: z.string().min(1),
  resolvedMemberId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
});
export type OrgMention = z.infer<typeof OrgMentionSchema>;

export const OrgInboxMessageItemSchema = z.object({
  delivery: OrgDeliverySchema,
  message: OrgMessageSchema,
  threadTitle: z.string().default(""),
  threadKind: OrgThreadKindSchema.default("channel"),
  projectName: z.string().optional(),
});
export type OrgInboxMessageItem = z.infer<typeof OrgInboxMessageItemSchema>;

export const CreateOrgThreadInputSchema = z.object({
  kind: OrgThreadKindSchema,
  title: z.string().trim().max(120).default(""),
  description: z.string().trim().max(1000).optional(),
  ownerMemberId: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  isPrivate: z.boolean().optional(),
  participants: z.array(z.string().trim().min(1)).max(50).default([]),
  settings: OrgThreadSettingsSchema.partial().optional(),
});
export type CreateOrgThreadInput = z.infer<typeof CreateOrgThreadInputSchema>;

export const UpdateOrgThreadInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    participants: z.array(z.string().trim().min(1)).max(50).optional(),
    addParticipants: z.array(z.string().trim().min(1)).max(50).optional(),
    removeParticipants: z.array(z.string().trim().min(1)).max(50).optional(),
    settings: OrgThreadSettingsSchema.partial().optional(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .refine(
    (v) =>
      !(
        v.participants !== undefined &&
        (v.addParticipants !== undefined || v.removeParticipants !== undefined)
      ),
    { message: "Cannot combine participants with addParticipants or removeParticipants" },
  );
export type UpdateOrgThreadInput = z.infer<typeof UpdateOrgThreadInputSchema>;

export const ListOrgThreadsQuerySchema = z.object({
  memberId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().min(1).optional(),
  ),
  kinds: z.preprocess((v) => {
    if (v === undefined || v === null) return undefined;
    const rawItems = Array.isArray(v) ? v : typeof v === "string" ? [v] : null;
    if (!rawItems) return v;
    const parsed: string[] = [];
    for (const item of rawItems) {
      if (typeof item !== "string") return v;
      for (const part of item.split(",")) {
        const trimmed = part.trim();
        if (trimmed) parsed.push(trimmed);
      }
    }
    return parsed.length > 0 ? parsed : undefined;
  }, z.array(OrgThreadKindSchema).optional()),
  includeArchived: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) => v === true || v === "true" || v === "1"),
});
export type ListOrgThreadsQuery = z.infer<typeof ListOrgThreadsQuerySchema>;

export const PostOrgMessageInputSchema = z.object({
  msgType: OrgMessageTypeSchema.default("chat"),
  subject: z.string().max(160).default(""),
  bodyMd: z.string().trim().min(1).max(16_000),
  replyToMessageId: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  recipientMemberIds: z.array(z.string().trim().min(1)).max(50).optional(),
  payload: z.record(z.unknown()).optional(),
  idempotencyKey: z.string().trim().min(1).max(160).nullable().optional(),
  expectedThreadVersion: z.number().int().positive().optional(),
  hasNeedsYou: z.boolean().optional(),
});
export type PostOrgMessageInput = z.infer<typeof PostOrgMessageInputSchema>;

export const UpdateOrgDeliveryInputSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
});
export type UpdateOrgDeliveryInput = z.infer<typeof UpdateOrgDeliveryInputSchema>;

export const DirectorDailyDigestItemSchema = z.object({
  itemId: z.string().min(1),
  number: z.number().int().positive(),
  title: z.string().min(1),
  status: z.string().min(1),
  note: z.string().optional(),
  ticketCount: z.number().int().nonnegative().optional(),
  ageHours: z.number().nonnegative().optional(),
});
export type DirectorDailyDigestItem = z.infer<typeof DirectorDailyDigestItemSchema>;

export const DirectorDailyDigestSchema = z.object({
  projectId: z.string().min(1),
  dateKey: z.string().min(10).max(10),
  generatedAt: z.number().int().nonnegative(),
  windowHours: z.number().int().positive().default(24),
  directorMemberId: z.string().nullable().default(null),
  directorName: z.string().default("项目总管"),
  needsYou: z.array(DirectorDailyDigestItemSchema).default([]),
  completed: z.array(DirectorDailyDigestItemSchema).default([]),
  risksAndBlocked: z.array(DirectorDailyDigestItemSchema).default([]),
  inProgressCount: z.number().int().nonnegative().default(0),
  slowestInProgress: DirectorDailyDigestItemSchema.nullable().default(null),
  budgetSummary: z
    .object({
      dailyBudgetUsd: z.number().nonnegative().nullable().default(null),
      ticketsDispatchedInWindow: z.number().int().nonnegative().default(0),
    })
    .default({ dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 }),
  markdownSummary: z.string().default(""),
  projectProgressPct: z.number().int().min(0).max(100).nullable().optional(),
  totalWorkItemsCount: z.number().int().nonnegative().optional(),
  doneWorkItemsCount: z.number().int().nonnegative().optional(),
});
export type DirectorDailyDigest = z.infer<typeof DirectorDailyDigestSchema>;

// ==================== Mentions Parser ====================

export interface ParsedOrgMention {
  raw: string;
  kind: "member" | "role" | "template" | "all";
  key: string;
}

const MENTION_TOKEN_RE = /(?:^|[\s([{"'，。！？；：、])(@(?:所有人|all|role:[a-zA-Z0-9_-]+|template:[a-zA-Z0-9_-]+|[a-zA-Z0-9_\u4e00-\u9fff][a-zA-Z0-9_.\-\u4e00-\u9fff]*))/gi;

export function parseOrgMentions(text: string): ParsedOrgMention[] {
  if (!text || !text.includes("@")) return [];
  const results: ParsedOrgMention[] = [];
  const seen = new Set<string>();
  MENTION_TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = MENTION_TOKEN_RE.exec(text)) !== null) {
    const raw = match[1];
    if (!raw) continue;
    const body = raw.slice(1);
    let parsed: ParsedOrgMention;
    if (body.toLowerCase() === "all" || body === "所有人") {
      parsed = { raw, kind: "all", key: "all" };
    } else if (body.toLowerCase().startsWith("role:")) {
      parsed = { raw, kind: "role", key: body.slice(5).toLowerCase() };
    } else if (body.toLowerCase().startsWith("template:")) {
      parsed = { raw, kind: "template", key: body.slice(9).toLowerCase() };
    } else {
      parsed = { raw, kind: "member", key: body };
    }
    const dedupKey = `${parsed.kind}:${parsed.key.toLowerCase()}`;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      results.push(parsed);
    }
  }
  return results;
}

// ==================== Server-Enforced Wake Matrix ====================

export interface EvaluateOrgMessageWakeInput {
  msgType: OrgMessageType;
  senderKind: "human" | "bot" | "agent" | "pipeline";
  recipientKind: "human" | "bot" | "agent" | "pipeline";
  deliveryReason: OrgDeliveryReason;
  threadKind: OrgThreadKind;
  hasNeedsYou?: boolean;
  isSelf?: boolean;
}

export interface EvaluateOrgMessageWakeResult {
  shouldDeliver: boolean;
  shouldWake: boolean;
  heldReason: string | null;
}

export function evaluateOrgMessageWake(
  input: EvaluateOrgMessageWakeInput,
): EvaluateOrgMessageWakeResult {
  const isRecipientBot = input.recipientKind === "bot" || input.recipientKind === "agent";
  const isSenderHuman = input.senderKind === "human";

  if (input.isSelf && isRecipientBot) {
    return {
      shouldDeliver: false,
      shouldWake: false,
      heldReason: "self_wake_forbidden",
    };
  }

  // @all NEVER wakes bots
  if (input.deliveryReason === "all_mention" && isRecipientBot) {
    return {
      shouldDeliver: false,
      shouldWake: false,
      heldReason: "all_mention_human_only",
    };
  }

  // status NEVER wakes anyone
  if (input.msgType === "status") {
    return {
      shouldDeliver: true,
      shouldWake: false,
      heldReason: null,
    };
  }

  if (input.msgType === "report") {
    return {
      shouldDeliver: true,
      shouldWake: Boolean(input.hasNeedsYou),
      heldReason: null,
    };
  }

  if (input.msgType === "system") {
    const wakes =
      input.deliveryReason === "direct" ||
      input.deliveryReason === "escalation" ||
      (input.deliveryReason === "digest" && Boolean(input.hasNeedsYou));
    return {
      shouldDeliver: true,
      shouldWake: wakes,
      heldReason: null,
    };
  }

  if (input.msgType === "chat") {
    if (isRecipientBot) {
      const wakeBot =
        isSenderHuman &&
        (input.deliveryReason === "direct" ||
          input.deliveryReason === "mention" ||
          input.threadKind === "home" ||
          input.threadKind === "dm");
      return {
        shouldDeliver: true,
        shouldWake: wakeBot,
        heldReason: null,
      };
    }
    const wakeHuman =
      input.deliveryReason === "direct" ||
      input.deliveryReason === "mention" ||
      input.deliveryReason === "role_mention" ||
      input.deliveryReason === "all_mention" ||
      input.threadKind === "dm";
    return {
      shouldDeliver: true,
      shouldWake: wakeHuman,
      heldReason: null,
    };
  }

  if (
    input.deliveryReason === "thread_participant" &&
    isRecipientBot &&
    input.threadKind === "channel"
  ) {
    return {
      shouldDeliver: true,
      shouldWake: false,
      heldReason: null,
    };
  }

  // question | answer | assign | handoff | escalation | decision
  return {
    shouldDeliver: true,
    shouldWake: true,
    heldReason: null,
  };
}

// ==================== Director Daily Digest Formatter ====================

export function formatDirectorDailyDigestMarkdown(digest: DirectorDailyDigest): string {
  const lines: string[] = [];

  lines.push(`【需要你决定】(${digest.needsYou.length})`);
  if (digest.needsYou.length === 0) {
    lines.push("- 暂无");
  } else {
    for (const item of digest.needsYou) {
      lines.push(`- item:${item.number} ${item.title}${item.note ? `（${item.note}）` : ""}`);
    }
  }

  lines.push("");
  lines.push(`【已完成】(${digest.completed.length})`);
  if (digest.completed.length === 0) {
    lines.push("- 暂无");
  } else {
    for (const item of digest.completed) {
      const tInfo = item.ticketCount ? ` · 关联 ${item.ticketCount} 张工单` : "";
      lines.push(`- item:${item.number} ${item.title}${tInfo}`);
    }
  }

  lines.push("");
  lines.push(`【风险与阻塞】(${digest.risksAndBlocked.length})`);
  if (digest.risksAndBlocked.length === 0) {
    lines.push("- 暂无");
  } else {
    for (const item of digest.risksAndBlocked) {
      lines.push(`- item:${item.number} ${item.title}${item.note ? ` — ${item.note}` : ""}`);
    }
  }

  lines.push("");
  const slowest = digest.slowestInProgress
    ? `，最慢一项：item:${digest.slowestInProgress.number} ${digest.slowestInProgress.title}（${Math.round(digest.slowestInProgress.ageHours ?? 0)}h）`
    : "";
  lines.push(`【进行中】共 ${digest.inProgressCount} 项${slowest}`);

  const budgetPart =
    digest.budgetSummary.dailyBudgetUsd != null
      ? `日预算 $${digest.budgetSummary.dailyBudgetUsd}`
      : "未设置日预算";
  lines.push(`（近 ${digest.windowHours}h 派发 ${digest.budgetSummary.ticketsDispatchedInWindow} 张工单 · ${budgetPart}）`);

  return lines.join("\n");
}

// ==================== Bot Tool Surface Gate ====================

export const FORBIDDEN_BOT_EXECUTION_TOOLS: ReadonlySet<string> = new Set([
  "write_file",
  "edit_file",
  "delete_file",
  "shell",
  "bash",
  "exec",
  "run_command",
  "git_commit",
  "git_push",
  "merge_branch",
  "gen_image",
  "gen_audio",
  "create_member",
  "edit_charter",
  "org_memory_note",
  "org_memory_topic_write",
  "org_memory_forget",
]);

export function assertBotToolSurfaceReadOnlyAndCoordination(toolNames: readonly string[]): {
  valid: boolean;
  forbiddenTools: string[];
} {
  const forbiddenTools: string[] = [];
  for (const rawName of toolNames) {
    const clean = rawName.trim().toLowerCase();
    if (FORBIDDEN_BOT_EXECUTION_TOOLS.has(clean)) {
      forbiddenTools.push(rawName);
    }
  }
  return {
    valid: forbiddenTools.length === 0,
    forbiddenTools,
  };
}
