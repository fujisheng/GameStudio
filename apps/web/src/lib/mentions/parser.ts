import {
  extractMentionsWithOffsets,
  extractStructuredMentionsFromPayload,
  findMarkdownCodeRanges,
  isOffsetInsideRanges,
  type OrgMessage,
  type StructuredMention,
} from "@gamestudio/protocol";
import type {
  ActiveMentionTrigger,
  MentionCandidate,
  MentionDocLike,
  MentionMemberLike,
  MentionSegment,
  MentionSourceAdapter,
  MentionWorkItemLike,
} from "./types";

const TRIGGER_PREFIX_OK_RE = /^[\s([{"'，。！？；：、>]$/;

export function normalizeMentionHandle(handle: string): string {
  const clean = handle.trim();
  if (!clean) return "@";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

export function resolveMentionMemberId(member: MentionMemberLike): string {
  return (member.memberId ?? member.id ?? "").trim();
}

/**
 * 基于真实光标位置（selectionStart/selectionEnd）检测当前活跃的 `@` 提及触发片段。
 * 跳过围栏代码块、行内代码（含未闭合反引号）、邮箱中间的 `@` 以及有选区高亮的状态。
 */
export function findActiveMentionTrigger(
  text: string,
  selectionStart: number,
  selectionEnd: number = selectionStart,
): ActiveMentionTrigger | null {
  if (!text || selectionStart !== selectionEnd) return null;
  const caret = Math.max(0, Math.min(selectionStart, text.length));
  if (caret === 0) return null;

  const codeRanges = findMarkdownCodeRanges(text, {
    treatUnclosedInlineAsCode: true,
  });
  if (isOffsetInsideRanges(caret - 1, codeRanges) || isOffsetInsideRanges(caret, codeRanges)) {
    return null;
  }

  let atIdx = -1;
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = text[i]!;
    if (ch === "@") {
      atIdx = i;
      break;
    }
    if (/\s/.test(ch)) {
      return null;
    }
  }
  if (atIdx < 0) return null;
  if (isOffsetInsideRanges(atIdx, codeRanges)) {
    return null;
  }

  if (atIdx > 0 && !TRIGGER_PREFIX_OK_RE.test(text[atIdx - 1]!)) {
    return null;
  }

  const query = text.slice(atIdx + 1, caret);
  if (query.includes("@")) return null;
  return {
    start: atIdx,
    end: caret,
    query,
  };
}

/**
 * 在真实触发区间 `[trigger.start, trigger.end)` 原位插入 `@handle `，
 * 并返回插入后的新文本与下一个光标位置。
 */
export function applyMentionInsertion(
  text: string,
  trigger: ActiveMentionTrigger,
  rawHandle: string,
): { value: string; nextCursor: number; offset: number; length: number; handle: string } {
  const handle = normalizeMentionHandle(rawHandle);
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const hasTrailingSpace = after.length > 0 && /^\s/.test(after[0]!);
  const inserted = hasTrailingSpace ? handle : `${handle} `;
  const value = `${before}${inserted}${after}`;
  const nextCursor = trigger.start + handle.length + 1;
  return {
    value,
    nextCursor,
    offset: trigger.start,
    length: handle.length,
    handle,
  };
}

function spansOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * 当用户在文本中增删文字后，重新校准已追踪结构化提及的 `offset`/`length`，
 * 并自动剔除已删除或已落入代码块内的条目。
 */
export function reconcileStructuredMentions(
  text: string,
  tracked: ReadonlyArray<StructuredMention>,
): StructuredMention[] {
  if (!text || tracked.length === 0) return [];
  const codeRanges = findMarkdownCodeRanges(text);
  const occupied: Array<{ start: number; end: number }> = [];
  const out: StructuredMention[] = [];

  for (const m of tracked) {
    const handle = normalizeMentionHandle(m.handle);
    const needleLower = handle.toLowerCase();
    const hayLower = text.toLowerCase();

    let foundStart = -1;
    // Prefer exact previous offset first
    if (
      m.offset !== undefined &&
      m.offset >= 0 &&
      m.offset + handle.length <= text.length &&
      hayLower.slice(m.offset, m.offset + handle.length) === needleLower &&
      !isOffsetInsideRanges(m.offset, codeRanges) &&
      !occupied.some((sp) => spansOverlap(m.offset!, m.offset! + handle.length, sp.start, sp.end))
    ) {
      foundStart = m.offset;
    } else {
      let searchFrom = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      while (searchFrom <= hayLower.length - needleLower.length) {
        const idx = hayLower.indexOf(needleLower, searchFrom);
        if (idx === -1) break;
        const end = idx + handle.length;
        const prevOk = idx === 0 || TRIGGER_PREFIX_OK_RE.test(text[idx - 1]!);
        const insideCode =
          isOffsetInsideRanges(idx, codeRanges) ||
          occupied.some((sp) => spansOverlap(idx, end, sp.start, sp.end));
        if (prevOk && !insideCode) {
          const dist = m.offset !== undefined ? Math.abs(idx - m.offset) : idx;
          if (dist < bestDist) {
            bestDist = dist;
            foundStart = idx;
          }
        }
        searchFrom = idx + 1;
      }
    }

    if (foundStart !== -1) {
      occupied.push({ start: foundStart, end: foundStart + handle.length });
      out.push({
        id: m.id,
        kind: m.kind,
        handle,
        displayLabel: m.displayLabel,
        offset: foundStart,
        length: handle.length,
      });
    }
  }

  return out.sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
}

export function extractMentionsFromOrgMessage(
  message: Pick<OrgMessage, "payload"> & { mentions?: ReadonlyArray<StructuredMention> },
): StructuredMention[] {
  if (Array.isArray(message.mentions) && message.mentions.length > 0) {
    return [...message.mentions];
  }
  return extractStructuredMentionsFromPayload(message.payload);
}

export interface SegmentTextWithMentionsOptions {
  mentions?: ReadonlyArray<StructuredMention>;
  members?: ReadonlyArray<MentionMemberLike>;
  /** 当外层已按偏移切片时传入全局字符起始偏移 */
  baseOffset?: number;
  /** 若外层已计算 codeRanges（避免重复扫描），直接复用 */
  codeRanges?: ReadonlyArray<{ start: number; end: number }>;
  /** 跳过内部代码区间检测（例如 Markdown 渲染器已处于非代码节点时） */
  skipCodeScan?: boolean;
}

/**
 * 将一段文本拆分为普通文本与结构化 `@` 提及片段：
 * 1) 优先使用结构化 `mentions` 的精确 `offset`/`length` 与 `id`（规避同名碰撞与改名失效）；
 * 2) 其次对未覆盖区域执行代码感知的 `extractMentionsWithOffsets`；
 * 3) 跳过代码块、行内代码、邮箱与 `@scope/pkg`。
 */
export function segmentTextWithMentions(
  text: string,
  options: SegmentTextWithMentionsOptions = {},
): MentionSegment[] {
  if (!text) return [];
  if (!text.includes("@")) {
    return [{ type: "text", text, start: 0, end: text.length }];
  }

  const baseOffset = options.baseOffset ?? 0;
  const codeRanges = options.skipCodeScan
    ? []
    : (options.codeRanges ?? findMarkdownCodeRanges(text));
  const members = options.members ?? [];

  const bySlug = new Map<string, MentionMemberLike>();
  const byName = new Map<string, MentionMemberLike[]>();
  for (const mem of members) {
    const mid = resolveMentionMemberId(mem);
    if (!mid) continue;
    if (mem.slug) bySlug.set(mem.slug.toLowerCase(), mem);
    const nKey = mem.displayName.toLowerCase();
    const bucket = byName.get(nKey);
    if (bucket) bucket.push(mem);
    else byName.set(nKey, [mem]);
  }

  const resolveMemberByKey = (key: string): MentionMemberLike | null => {
    const lower = key.toLowerCase();
    const slugHit = bySlug.get(lower);
    if (slugHit) return slugHit;
    const bucket = byName.get(lower) ?? [];
    if (bucket.length === 1) return bucket[0]!;
    return null;
  };

  const resolvedSpans: Array<{
    start: number;
    end: number;
    mention: StructuredMention;
  }> = [];

  const addSpan = (start: number, end: number, mention: StructuredMention) => {
    if (start < 0 || end <= start || end > text.length) return;
    if (
      !options.skipCodeScan &&
      (isOffsetInsideRanges(start + baseOffset, codeRanges) ||
        isOffsetInsideRanges(end - 1 + baseOffset, codeRanges))
    ) {
      return;
    }
    if (resolvedSpans.some((sp) => spansOverlap(start, end, sp.start, sp.end))) {
      return;
    }
    resolvedSpans.push({ start, end, mention });
  };

  // 1. Structured mentions with exact offsets
  const structuredMentions = options.mentions ?? [];
  const structuredByHandle = new Map<string, StructuredMention[]>();
  for (const sm of structuredMentions) {
    const handle = normalizeMentionHandle(sm.handle);
    const key = handle.toLowerCase();
    const bucket = structuredByHandle.get(key);
    if (bucket) bucket.push({ ...sm, handle });
    else structuredByHandle.set(key, [{ ...sm, handle }]);

    if (sm.offset !== undefined && sm.length !== undefined) {
      const localStart = sm.offset - baseOffset;
      const localEnd = localStart + sm.length;
      if (
        localStart >= 0 &&
        localEnd <= text.length &&
        text.slice(localStart, localEnd).toLowerCase() === handle.toLowerCase()
      ) {
        addSpan(localStart, localEnd, { ...sm, handle });
      }
    }
  }

  // 2. Fallback code-aware scan for any uncovered @ token
  const scanned = extractMentionsWithOffsets(text);
  for (const sp of scanned) {
    const end = sp.offset + sp.length;
    if (resolvedSpans.some((existing) => spansOverlap(sp.offset, end, existing.start, existing.end))) {
      continue;
    }
    const handleLower = sp.raw.toLowerCase();
    const smBucket = structuredByHandle.get(handleLower);
    if (smBucket && smBucket.length > 0) {
      const sm = smBucket[0]!;
      addSpan(sp.offset, end, {
        ...sm,
        offset: sp.offset + baseOffset,
        length: sp.length,
      });
      continue;
    }

    if (sp.kind === "all") {
      addSpan(sp.offset, end, {
        id: "all",
        kind: "all",
        handle: sp.raw,
        displayLabel: "所有人",
        offset: sp.offset + baseOffset,
        length: sp.length,
      });
    } else if (sp.kind === "role" || sp.kind === "template") {
      addSpan(sp.offset, end, {
        id: `${sp.kind}:${sp.key}`,
        kind: "role",
        handle: sp.raw,
        displayLabel: sp.key,
        offset: sp.offset + baseOffset,
        length: sp.length,
      });
    } else if (sp.kind === "task") {
      addSpan(sp.offset, end, {
        id: sp.key,
        kind: "task",
        handle: sp.raw,
        displayLabel: sp.key,
        offset: sp.offset + baseOffset,
        length: sp.length,
      });
    } else if (sp.kind === "doc") {
      addSpan(sp.offset, end, {
        id: sp.key,
        kind: "doc",
        handle: sp.raw,
        displayLabel: sp.key,
        offset: sp.offset + baseOffset,
        length: sp.length,
      });
    } else {
      const hit = resolveMemberByKey(sp.key);
      if (hit) {
        addSpan(sp.offset, end, {
          id: resolveMentionMemberId(hit),
          kind: "member",
          handle: sp.raw,
          displayLabel: hit.displayName,
          offset: sp.offset + baseOffset,
          length: sp.length,
        });
      }
    }
  }

  if (resolvedSpans.length === 0) {
    return [{ type: "text", text, start: 0, end: text.length }];
  }

  resolvedSpans.sort((a, b) => a.start - b.start);
  const segments: MentionSegment[] = [];
  let cursor = 0;
  for (const sp of resolvedSpans) {
    if (sp.start > cursor) {
      segments.push({
        type: "text",
        text: text.slice(cursor, sp.start),
        start: cursor,
        end: sp.start,
      });
    }
    segments.push({
      type: "mention",
      text: text.slice(sp.start, sp.end),
      start: sp.start,
      end: sp.end,
      mention: sp.mention,
    });
    cursor = sp.end;
  }
  if (cursor < text.length) {
    segments.push({
      type: "text",
      text: text.slice(cursor),
      start: cursor,
      end: text.length,
    });
  }
  return segments;
}

export interface CreateOrgMentionAdapterOptions {
  members?: ReadonlyArray<MentionMemberLike>;
  workItems?: ReadonlyArray<MentionWorkItemLike>;
  docs?: ReadonlyArray<MentionDocLike>;
  includeAll?: boolean;
  includeRoles?: boolean;
  limit?: number;
}

export function createOrgMentionAdapter(
  options: CreateOrgMentionAdapterOptions,
): MentionSourceAdapter {
  const {
    members = [],
    workItems = [],
    docs = [],
    includeAll = true,
    includeRoles = true,
    limit = 8,
  } = options;

  return {
    search(query: string): MentionCandidate[] {
      const needle = query.trim().toLowerCase();
      const out: MentionCandidate[] = [];

      if (includeAll && (!needle || "all".includes(needle) || "所有人".includes(needle))) {
        out.push({
          key: "all",
          id: "all",
          kind: "all",
          handle: "@all",
          displayLabel: "所有人",
          meta: "仅人类（不唤醒 Bot）",
        });
      }

      const roleSet = new Set<string>();
      for (const mem of members) {
        if (mem.enabled === false || mem.isActive === false) continue;
        const memberId = resolveMentionMemberId(mem);
        if (!memberId) continue;
        const slug = (mem.slug || mem.displayName).trim();
        const handle = normalizeMentionHandle(slug);
        if (
          !needle ||
          slug.toLowerCase().includes(needle) ||
          mem.displayName.toLowerCase().includes(needle)
        ) {
          const kindLabel =
            mem.kind === "human"
              ? "人类"
              : mem.kind === "bot" || mem.kind === "agent"
                ? "Bot"
                : "成员";
          out.push({
            key: `mem:${memberId}`,
            id: memberId,
            kind: "member",
            handle,
            displayLabel: mem.displayName,
            meta: `${mem.displayName} (${kindLabel})`,
          });
        }
        if (includeRoles && mem.orgRole && !roleSet.has(mem.orgRole)) {
          roleSet.add(mem.orgRole);
          const roleKey = `role:${mem.orgRole}`;
          if (!needle || roleKey.toLowerCase().includes(needle) || mem.orgRole.toLowerCase().includes(needle)) {
            out.push({
              key: roleKey,
              id: roleKey,
              kind: "role",
              handle: `@${roleKey}`,
              displayLabel: mem.orgRole,
              meta: "按角色提及",
            });
          }
        }
      }

      for (const wi of workItems) {
        const keyToken = `WI-${wi.number}`;
        if (
          !needle ||
          keyToken.toLowerCase().includes(needle) ||
          `task:${wi.id}`.toLowerCase().includes(needle) ||
          wi.title.toLowerCase().includes(needle)
        ) {
          out.push({
            key: `task:${wi.id}`,
            id: wi.id,
            kind: "task",
            handle: `@${keyToken}`,
            displayLabel: wi.title,
            meta: `任务 · ${wi.title}`,
          });
        }
      }

      for (const doc of docs) {
        const normalizedPath = doc.path.trim();
        if (!normalizedPath) continue;
        const label = (doc.title?.trim() || normalizedPath.split("/").pop() || normalizedPath);
        if (
          !needle ||
          normalizedPath.toLowerCase().includes(needle) ||
          label.toLowerCase().includes(needle) ||
          `doc:${normalizedPath}`.toLowerCase().includes(needle)
        ) {
          out.push({
            key: `doc:${normalizedPath}`,
            id: normalizedPath,
            kind: "doc",
            handle: `@doc:${normalizedPath}`,
            displayLabel: label,
            meta: `文档 · ${label}`,
          });
        }
      }

      return out.slice(0, limit);
    },
  };
}
