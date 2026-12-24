import { z } from "zod";

export const SEARCH_HIT_KINDS = [
  "project",
  "work_item",
  "report",
  "wiki_doc",
  "member",
  "thread",
] as const;

export const SEARCH_QUERY_MAX_LEN = 200;
export const SEARCH_DEFAULT_LIMIT_PER_KIND = 25;
export const SEARCH_MAX_LIMIT_PER_KIND = 100;
export const SEARCH_MAX_TOTAL_HITS = 100;

export const SearchHitKindSchema = z.enum(SEARCH_HIT_KINDS);
export type SearchHitKind = z.infer<typeof SearchHitKindSchema>;

function preprocessQueryText(value: unknown): unknown {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  return value;
}

function preprocessKinds(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const rawItems: unknown[] = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [value];
  const out: unknown[] = [];
  for (const item of rawItems) {
    if (typeof item === "string") {
      for (const part of item.split(",")) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    } else {
      out.push(item);
    }
  }
  return out.length > 0 ? Array.from(new Set(out)) : undefined;
}

function preprocessProjectId(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return value;
}

function preprocessLimit(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  }
  return value;
}

/** GET /api/search 查询参数校验（空/空白 q 返回空结果；超长 q、未知 kinds、非法 limit 返回 400） */
export const SearchQuerySchema = z.object({
  q: z.preprocess(
    preprocessQueryText,
    z.string().max(SEARCH_QUERY_MAX_LEN).default(""),
  ),
  kinds: z.preprocess(
    preprocessKinds,
    z.array(SearchHitKindSchema).min(1).optional(),
  ),
  projectId: z.preprocess(
    preprocessProjectId,
    z.string().min(1).max(128).optional(),
  ),
  limit: z.preprocess(
    preprocessLimit,
    z
      .number()
      .int()
      .min(1)
      .max(SEARCH_MAX_LIMIT_PER_KIND)
      .optional()
      .default(SEARCH_DEFAULT_LIMIT_PER_KIND),
  ),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/** 跨项目全局搜索单条命中 */
export const SearchHitSchema = z.object({
  id: z.string().min(1),
  kind: SearchHitKindSchema,
  title: z.string().min(1),
  subtitle: z.string().optional(),
  snippet: z.string().optional(),
  projectId: z.string().min(1).optional(),
  projectName: z.string().min(1).optional(),
  score: z.number().optional(),
  meta: z.record(z.unknown()).optional(),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

/** 分组命中集合（固定包含全部 6 个类别键） */
export const SearchGroupsSchema = z.object({
  project: z.array(SearchHitSchema),
  work_item: z.array(SearchHitSchema),
  report: z.array(SearchHitSchema),
  wiki_doc: z.array(SearchHitSchema),
  member: z.array(SearchHitSchema),
  thread: z.array(SearchHitSchema),
});
export type SearchGroups = z.infer<typeof SearchGroupsSchema>;

/** GET /api/search 响应体 */
export const SearchResponseSchema = z.object({
  query: z.string(),
  generatedAt: z.number().int().nonnegative(),
  groups: SearchGroupsSchema,
  total: z.number().int().nonnegative(),
  hasMore: z.boolean().optional(),
  totalMatched: z.number().int().nonnegative().optional(),
  groupTotals: z
    .record(SearchHitKindSchema, z.number().int().nonnegative())
    .optional(),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;
