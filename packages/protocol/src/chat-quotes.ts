import { z } from "zod";

/** 单条会话消息最多附带的引用条目数 */
export const CHAT_MESSAGE_MAX_QUOTES = 6;

/** 发起引用所在的会话或内容视图类型 */
export const ChatQuoteSourceSessionSchema = z.enum([
  "project_dispatch",
  "global_dispatch",
  "worker_session",
  "task_report",
  "wiki_doc",
  "org_thread",
  "work_item",
]);
export type ChatQuoteSourceSession = z.infer<typeof ChatQuoteSourceSessionSchema>;

/** 引用覆盖粒度：局部划词 / 整片消息 / 整张结构化卡片 */
export const ChatQuoteScopeSchema = z.enum(["selection", "message", "card"]);
export type ChatQuoteScope = z.infer<typeof ChatQuoteScopeSchema>;

/** 被引用原文节点语义类型 */
export const ChatQuoteTargetKindSchema = z.enum([
  "user_message",
  "assistant_message",
  "decision_card",
  "outcome_card",
  "progress_capsule",
  "error_card",
  "status_card",
  "worker_card",
  "explore_plan",
  "worker_assistant",
  "worker_user",
  "worker_progress",
  "worker_origin",
  "worker_tool",
  "task_report",
  "wiki_doc",
  "process_artifact",
]);
export type ChatQuoteTargetKind = z.infer<typeof ChatQuoteTargetKindSchema>;

/** 制作人附加引用时的处理意图：默认上下文 / 转为任务 / 仅作注释 */
export const ChatQuoteIntentSchema = z.enum(["default", "task", "note"]);
export type ChatQuoteIntent = z.infer<typeof ChatQuoteIntentSchema>;

/** 会话引用结构化实体（Codex 式划词引用 + 总控整片/卡片引用） */
export const ChatQuoteSchema = z.object({
  id: z.string().trim().min(1).max(120),
  sourceSession: ChatQuoteSourceSessionSchema,
  scope: ChatQuoteScopeSchema,
  targetKind: ChatQuoteTargetKindSchema,
  targetId: z.string().trim().min(1).max(160),
  subTargetId: z.string().trim().min(1).max(160).optional(),
  sourceLabel: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200).optional(),
  quoteText: z.string().trim().min(1).max(1600),
  prefixText: z.string().trim().max(160).optional(),
  suffixText: z.string().trim().max(160).optional(),
  meta: z.record(z.string().trim().min(1).max(64), z.string().max(240)).optional(),
  intent: ChatQuoteIntentSchema.optional().default("default"),
  note: z.string().trim().max(1000).optional(),
});
export type ChatQuote = z.infer<typeof ChatQuoteSchema>;

const SCOPE_LABELS: Readonly<Record<ChatQuoteScope, string>> = {
  selection: "局部划词",
  message: "整片消息",
  card: "整张卡片",
};

const INTENT_LABELS: Readonly<Record<ChatQuoteIntent, string>> = {
  default: "引用上下文",
  task: "转为任务",
  note: "仅作注释",
};

/**
 * 从任意消息 payload_json 对象中安全提取已持久化的 quotes 数组，自动忽略畸形项。
 */
export function extractChatQuotesFromPayload(payload: unknown): ChatQuote[] {
  if (!payload || typeof payload !== "object") {
    return [];
  }
  const rawQuotes = (payload as { quotes?: unknown }).quotes;
  if (!Array.isArray(rawQuotes) || rawQuotes.length === 0) {
    return [];
  }
  const valid: ChatQuote[] = [];
  for (const item of rawQuotes) {
    const parsed = ChatQuoteSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
    if (valid.length >= CHAT_MESSAGE_MAX_QUOTES) {
      break;
    }
  }
  return valid;
}

/**
 * 判断一条待发送会话消息是否包含有效可发送内容（正文非空，或至少有一条引用带非空批注 note）。
 */
export function hasSendableChatQuoteContent(
  text: string,
  quotes: ReadonlyArray<Pick<ChatQuote, "note">> = [],
): boolean {
  if (text.trim().length > 0) {
    return true;
  }
  return quotes.some((q) => Boolean(q.note?.trim()));
}

/**
 * 生成用于会话摘要、审计标题与 ExecutionTrace 的紧凑文本（优先采用用户正文，否则降级为引用批注/摘录）。
 */
export function deriveEffectiveTextWithQuotes(
  text: string,
  quotes: ReadonlyArray<Pick<ChatQuote, "note" | "title" | "quoteText" | "sourceLabel">> = [],
): string {
  const clean = text.trim();
  if (clean) {
    return clean;
  }
  const firstNote = quotes.find((q) => Boolean(q.note?.trim()))?.note?.trim();
  if (firstNote) {
    return firstNote;
  }
  const firstQuote = quotes[0];
  if (!firstQuote) {
    return "";
  }
  const head = firstQuote.title?.trim() || firstQuote.sourceLabel.trim();
  return `[引用 ${head}] ${firstQuote.quoteText.trim()}`;
}

function sanitizePromptLine(raw: string): string {
  return raw.replace(/```/g, "'''").trim();
}

export interface FormatChatQuotesOptions {
  channel: "coordinator" | "global_coordinator" | "explorer" | "worker";
}

/**
 * 将制作人附带的会话引用列表编译为干净、忠实且符合总控角色边界的提示词上下文块。
 * 严格不包含代码块围栏或架构拓扑箭头链。
 */
export function formatChatQuotesForPrompt(
  quotes: ReadonlyArray<ChatQuote>,
  _options: FormatChatQuotesOptions = { channel: "coordinator" },
): string {
  if (!quotes || quotes.length === 0) {
    return "";
  }

  const lines: string[] = [
    `【制作人附带引用上下文】（共 ${quotes.length} 条，引用定位与批注意图须关联回原文位置）：`,
  ];

  quotes.forEach((q, idx) => {
    const scopeLabel = SCOPE_LABELS[q.scope] ?? q.scope;
    const intentLabel = INTENT_LABELS[q.intent ?? "default"] ?? "引用上下文";
    const idLabel = q.subTargetId
      ? `${q.targetId}#${q.subTargetId}`
      : q.targetId;
    lines.push(
      `${idx + 1}. [${sanitizePromptLine(q.sourceLabel)} · ${scopeLabel} | 意图：${intentLabel} | id=${sanitizePromptLine(idLabel)}]`,
    );
    if (q.title?.trim()) {
      const titlePrefix =
        q.targetKind === "task_report"
          ? "来源报告"
          : q.targetKind === "wiki_doc" || q.targetKind === "process_artifact"
            ? "来源文档"
            : "卡片标题";
      lines.push(`   ${titlePrefix}：${sanitizePromptLine(q.title)}`);
    }
    if (q.meta?.docPath?.trim() && q.meta.docPath.trim() !== q.targetId) {
      lines.push(`   文档路径：${sanitizePromptLine(q.meta.docPath)}`);
    } else if (q.targetKind === "wiki_doc" || q.targetKind === "process_artifact") {
      lines.push(`   文档路径：${sanitizePromptLine(q.targetId)}`);
    }
    if (q.meta?.sectionLabel?.trim()) {
      lines.push(`   所属章节：${sanitizePromptLine(q.meta.sectionLabel)}`);
    }
    if (q.meta?.sourceTaskId?.trim()) {
      lines.push(`   关联任务：${sanitizePromptLine(q.meta.sourceTaskId)}`);
    }
    lines.push(`   原文引文：「${sanitizePromptLine(q.quoteText)}」`);
    if (q.prefixText?.trim() || q.suffixText?.trim()) {
      const pre = q.prefixText?.trim()
        ? `前文「${sanitizePromptLine(q.prefixText)}」`
        : "";
      const suf = q.suffixText?.trim()
        ? `后文「${sanitizePromptLine(q.suffixText)}」`
        : "";
      lines.push(`   上下文定位：${[pre, suf].filter(Boolean).join(" / ")}`);
    }
    if (q.note?.trim()) {
      lines.push(`   制作人批注：${sanitizePromptLine(q.note)}`);
    }
  });

  return lines.join("\n");
}

/**
 * 为子 Worker 直发消息合成最终投递给 Runtime 的文本；
 * 无引用时原样返回纯净消息正文，有引用时前置结构化引用上下文并保留用户指令。
 */
export function composeWorkerDirectMessageWithQuotes(
  message: string,
  quotes: ReadonlyArray<ChatQuote> = [],
): string {
  const cleanMessage = message.trim();
  if (!quotes || quotes.length === 0) {
    return cleanMessage;
  }
  const quoteBlock = formatChatQuotesForPrompt(quotes, { channel: "worker" });
  if (!cleanMessage) {
    return quoteBlock;
  }
  return `${quoteBlock}\n\n制作人补充指令：\n${cleanMessage}`;
}
