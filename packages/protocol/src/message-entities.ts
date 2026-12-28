import { z } from "zod";
import { ChatQuoteSchema, type ChatQuote } from "./chat-quotes.js";

/** 结构化 @ 提及实体类型 */
export const MentionEntityKindSchema = z.enum([
  "member",
  "role",
  "all",
  "task",
  "doc",
]);
export type MentionEntityKind = z.infer<typeof MentionEntityKindSchema>;

/** 单条结构化 @ 提及实体（保留精确字符偏移与展示快照） */
export const StructuredMentionSchema = z.object({
  id: z.string().trim().min(1).max(160),
  kind: MentionEntityKindSchema,
  handle: z.string().trim().min(1).max(160),
  displayLabel: z.string().trim().min(1).max(160),
  offset: z.number().int().nonnegative().optional(),
  length: z.number().int().positive().optional(),
});
export type StructuredMention = z.infer<typeof StructuredMentionSchema>;

/** 统一消息附件引用 */
export const MessageAttachmentRefSchema = z.object({
  id: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(260),
  url: z.string().trim().min(1).max(1000).optional(),
  mimeType: z.string().trim().min(1).max(120).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  isImage: z.boolean().optional(),
});
export type MessageAttachmentRef = z.infer<typeof MessageAttachmentRefSchema>;

/** 统一消息实体引用 */
export const MessageEntityRefSchema = z.object({
  kind: z.enum([
    "work_item",
    "ticket",
    "doc",
    "report",
    "thread",
    "member",
    "artifact",
    "url",
  ]),
  id: z.string().trim().min(1).max(260),
  label: z.string().trim().min(1).max(200).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type MessageEntityRef = z.infer<typeof MessageEntityRefSchema>;

/** 统一结构化消息实体信封 */
export const MessageEntityEnvelopeSchema = z.object({
  mentions: z.array(StructuredMentionSchema).max(50).default([]),
  quotes: z.array(ChatQuoteSchema).max(6).default([]),
  attachments: z.array(MessageAttachmentRefSchema).max(20).default([]),
  entityRefs: z.array(MessageEntityRefSchema).max(50).default([]),
});
export type MessageEntityEnvelope = z.infer<typeof MessageEntityEnvelopeSchema>;

function safeParseArray<T>(
  raw: unknown,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  maxItems: number,
): T[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const valid: T[] = [];
  for (const item of raw) {
    const parsed = schema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
    if (valid.length >= maxItems) break;
  }
  return valid;
}

/** 从任意消息 payload_json 对象中安全提取结构化 mentions 列表，忽略畸形项。 */
export function extractStructuredMentionsFromPayload(
  payload: unknown,
): StructuredMention[] {
  if (!payload || typeof payload !== "object") return [];
  const raw = (payload as { mentions?: unknown }).mentions;
  return safeParseArray(raw, StructuredMentionSchema, 50);
}

/** 从任意消息 payload_json 对象中安全提取统一消息实体信封，自动忽略畸形项。 */
export function extractMessageEntityEnvelopeFromPayload(
  payload: unknown,
): MessageEntityEnvelope {
  if (!payload || typeof payload !== "object") {
    return { mentions: [], quotes: [], attachments: [], entityRefs: [] };
  }
  const rec = payload as Record<string, unknown>;
  return {
    mentions: safeParseArray(rec.mentions, StructuredMentionSchema, 50),
    quotes: safeParseArray<ChatQuote>(rec.quotes, ChatQuoteSchema, 6),
    attachments: safeParseArray(rec.attachments, MessageAttachmentRefSchema, 20),
    entityRefs: safeParseArray(rec.entityRefs, MessageEntityRefSchema, 50),
  };
}

// ==================== Code-Aware Markdown Scanner ====================

export interface MarkdownCodeRange {
  start: number;
  end: number;
  kind: "fenced" | "inline";
}

function scanInlineCodeRanges(
  text: string,
  sliceStart: number,
  sliceEnd: number,
  treatUnclosedInlineAsCode: boolean,
  out: MarkdownCodeRange[],
): void {
  let pos = sliceStart;
  while (pos < sliceEnd) {
    if (text.charCodeAt(pos) !== 96 /* ` */) {
      pos += 1;
      continue;
    }
    let tickEnd = pos;
    while (tickEnd < sliceEnd && text.charCodeAt(tickEnd) === 96) {
      tickEnd += 1;
    }
    const tickLen = tickEnd - pos;

    // Look for a matching backtick run of exact length tickLen within sliceEnd
    let search = tickEnd;
    let foundEnd = -1;
    while (search < sliceEnd) {
      if (text.charCodeAt(search) !== 96) {
        search += 1;
        continue;
      }
      let closeEnd = search;
      while (closeEnd < sliceEnd && text.charCodeAt(closeEnd) === 96) {
        closeEnd += 1;
      }
      if (closeEnd - search === tickLen) {
        foundEnd = closeEnd;
        break;
      }
      search = closeEnd;
    }

    if (foundEnd !== -1) {
      out.push({ start: pos, end: foundEnd, kind: "inline" });
      pos = foundEnd;
    } else if (treatUnclosedInlineAsCode) {
      let lineEnd = text.indexOf("\n", tickEnd);
      if (lineEnd === -1 || lineEnd > sliceEnd) {
        lineEnd = sliceEnd;
      }
      out.push({ start: pos, end: lineEnd, kind: "inline" });
      pos = lineEnd + 1;
    } else {
      pos = tickEnd;
    }
  }
}

/**
 * 识别文本中的围栏代码块（``` / ~~~，含未闭合尾随围栏）与行内代码区间，
 * 供后端解析与前端补全/高亮统一跳过代码内的 `@` 标记。
 */
export function findMarkdownCodeRanges(
  text: string,
  opts?: { treatUnclosedInlineAsCode?: boolean },
): MarkdownCodeRange[] {
  if (!text) return [];
  const treatUnclosedInline = Boolean(opts?.treatUnclosedInlineAsCode);
  const ranges: MarkdownCodeRange[] = [];

  let lineStart = 0;
  let plainStart = 0;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceStart = -1;
  const len = text.length;

  while (lineStart <= len) {
    const nlIdx = text.indexOf("\n", lineStart);
    const lineEnd = nlIdx === -1 ? len : nlIdx;
    const line = text.slice(lineStart, lineEnd).replace(/\r$/, "");

    if (fenceChar) {
      const closeMatch = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (
        closeMatch &&
        closeMatch[1]![0] === fenceChar &&
        closeMatch[1]!.length >= fenceLen
      ) {
        const blockEnd = nlIdx === -1 ? len : nlIdx + 1;
        ranges.push({ start: fenceStart, end: blockEnd, kind: "fenced" });
        fenceChar = "";
        fenceLen = 0;
        fenceStart = -1;
        plainStart = blockEnd;
      }
    } else {
      const openMatch = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (openMatch) {
        const marker = openMatch[1]!;
        const info = openMatch[2] ?? "";
        const ch = marker[0]!;
        // Per CommonMark, backtick fence info strings cannot contain backticks
        if (ch === "~" || !info.includes("`")) {
          if (plainStart < lineStart) {
            scanInlineCodeRanges(
              text,
              plainStart,
              lineStart,
              treatUnclosedInline,
              ranges,
            );
          }
          fenceChar = ch;
          fenceLen = marker.length;
          fenceStart = lineStart;
        }
      }
    }

    if (nlIdx === -1) break;
    lineStart = nlIdx + 1;
  }

  if (fenceChar) {
    ranges.push({ start: fenceStart, end: len, kind: "fenced" });
  } else if (plainStart < len) {
    scanInlineCodeRanges(text, plainStart, len, treatUnclosedInline, ranges);
  }

  return ranges;
}

export function isOffsetInsideRanges(
  offset: number,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  for (const r of ranges) {
    if (offset >= r.start && offset < r.end) return true;
  }
  return false;
}

function doesSpanOverlapRanges(
  start: number,
  end: number,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  for (const r of ranges) {
    if (start < r.end && end > r.start) return true;
  }
  return false;
}

export interface ExtractedMentionSpan {
  raw: string;
  kind: "member" | "role" | "template" | "all" | "task" | "doc";
  key: string;
  offset: number;
  length: number;
}

const MENTION_SCAN_RE =
  /(^|[\s([{"'，。！？；：、>])(@(?:所有人|all(?![a-zA-Z0-9_.\-\u4e00-\u9fff])|role:[a-zA-Z0-9_-]+|template:[a-zA-Z0-9_-]+|doc:[a-zA-Z0-9_.\-/\u4e00-\u9fff]+|task:[a-zA-Z0-9_.\-]+|WI-\d+|[a-zA-Z0-9_\u4e00-\u9fff][a-zA-Z0-9_.\-\u4e00-\u9fff]*))/gi;

/**
 * 跳过围栏代码块、行内代码、邮箱地址与 npm scoped 包名（如 `@gamestudio/protocol`），
 * 提取文本中每一次出现的 `@` 提及并保留精确 UTF-16 字符偏移与长度。
 */
export function extractMentionsWithOffsets(text: string): ExtractedMentionSpan[] {
  if (!text || !text.includes("@")) return [];
  const codeRanges = findMarkdownCodeRanges(text);
  const results: ExtractedMentionSpan[] = [];
  MENTION_SCAN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = MENTION_SCAN_RE.exec(text)) !== null) {
    const prefix = match[1] ?? "";
    const raw = match[2];
    if (!raw) continue;
    const offset = match.index + prefix.length;
    const length = raw.length;
    const end = offset + length;

    // Skip npm scoped packages like @gamestudio/protocol
    const nextChar = text[end];
    const body = raw.slice(1);
    const bodyLower = body.toLowerCase();
    const isPrefixedEntity =
      bodyLower.startsWith("role:") ||
      bodyLower.startsWith("template:") ||
      bodyLower.startsWith("doc:") ||
      bodyLower.startsWith("task:");
    if (!isPrefixedEntity && nextChar === "/") {
      continue;
    }

    if (doesSpanOverlapRanges(offset, end, codeRanges)) {
      continue;
    }

    if (bodyLower === "all" || body === "所有人") {
      results.push({ raw, kind: "all", key: "all", offset, length });
    } else if (bodyLower.startsWith("role:")) {
      results.push({
        raw,
        kind: "role",
        key: body.slice(5).toLowerCase(),
        offset,
        length,
      });
    } else if (bodyLower.startsWith("template:")) {
      results.push({
        raw,
        kind: "template",
        key: body.slice(9).toLowerCase(),
        offset,
        length,
      });
    } else if (bodyLower.startsWith("doc:")) {
      const docKey = body.slice(4);
      if (docKey) {
        results.push({ raw, kind: "doc", key: docKey, offset, length });
      }
    } else if (bodyLower.startsWith("task:")) {
      const taskKey = body.slice(5);
      if (taskKey) {
        results.push({ raw, kind: "task", key: taskKey, offset, length });
      }
    } else if (/^wi-\d+$/i.test(body)) {
      results.push({ raw, kind: "task", key: body.toUpperCase(), offset, length });
    } else {
      results.push({ raw, kind: "member", key: body, offset, length });
    }
  }
  return results;
}
