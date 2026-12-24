import {
  SearchResponseSchema,
  type SearchHitKind,
  type SearchResponse,
} from "@gamestudio/protocol";
import { requestJson } from "../api";

export interface SearchStudioOptions {
  kinds?: ReadonlyArray<SearchHitKind>;
  projectId?: string;
  limit?: number;
  signal?: AbortSignal;
}

export function createEmptySearchResponse(query = ""): SearchResponse {
  return {
    query,
    generatedAt: Date.now(),
    groups: {
      project: [],
      work_item: [],
      report: [],
      wiki_doc: [],
      member: [],
      thread: [],
    },
    total: 0,
    hasMore: false,
    totalMatched: 0,
    groupTotals: {
      project: 0,
      work_item: 0,
      report: 0,
      wiki_doc: 0,
      member: 0,
      thread: 0,
    },
  };
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError";
}

/**
 * 调用跨项目全局全文搜索接口 GET /api/search（G-13）。
 * 严格使用 SearchResponseSchema 校验返回结构，以便在旧服务端或异常响应时交由上层平滑降级。
 */
export async function searchStudio(
  query: string,
  options: SearchStudioOptions = {},
): Promise<SearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return createEmptySearchResponse("");
  }

  const sp = new URLSearchParams();
  sp.set("q", trimmed);
  if (options.kinds && options.kinds.length > 0) {
    sp.set("kinds", options.kinds.join(","));
  }
  if (options.projectId && options.projectId.trim()) {
    sp.set("projectId", options.projectId.trim());
  }
  if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
    sp.set("limit", String(Math.max(1, Math.min(100, Math.round(options.limit)))));
  }

  const raw = await requestJson<unknown>(`/api/search?${sp.toString()}`, {
    signal: options.signal,
  });
  const parsed = SearchResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("全局搜索响应结构不符合协议约束");
  }
  return parsed.data;
}
