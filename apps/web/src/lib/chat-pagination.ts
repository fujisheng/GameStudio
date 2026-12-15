import type {
  DispatchMessage,
  DispatchMessagePagination,
  DispatchOutlineItem,
} from "./api";

export const DISPATCH_CHAT_PAGE_SIZE = 30;

export function formatOutlinePreview(contentMd: string, maxLen = 64): string {
  const collapsed = contentMd.replace(/\s+/g, " ").trim();
  if (!collapsed) {
    return "(空消息)";
  }
  if (collapsed.length <= maxLen) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

export function buildOutlineFromMessages(
  messages: DispatchMessage[],
): DispatchOutlineItem[] {
  let turnIndex = 0;
  const outline: DispatchOutlineItem[] = [];
  for (const msg of messages) {
    if (msg.role !== "user") {
      continue;
    }
    turnIndex += 1;
    let previewSource = msg.contentMd.trim();
    if (!previewSource) {
      const rawAtts = Array.isArray(msg.payload?.attachments)
        ? (msg.payload.attachments as Array<{ name?: string }>)
            .filter((a) => typeof a?.name === "string" && a.name.trim())
            .map((a) => a.name!.trim())
        : [];
      if (rawAtts.length === 1) {
        previewSource = `[图片] ${rawAtts[0]}`;
      } else if (rawAtts.length > 1) {
        previewSource = `[图片 ×${rawAtts.length}] ${rawAtts[0]}`;
      }
    }
    outline.push({
      id: msg.id,
      turnIndex,
      preview: formatOutlinePreview(previewSource),
      createdAt: msg.createdAt,
    });
  }
  return outline;
}

export function prependOlderMessages(
  existing: DispatchMessage[],
  older: DispatchMessage[],
): DispatchMessage[] {
  if (older.length === 0) {
    return existing;
  }
  const seen = new Set(existing.map((m) => m.id));
  const uniqueOlder = older.filter((m) => !seen.has(m.id));
  if (uniqueOlder.length === 0) {
    return existing;
  }
  return [...uniqueOlder, ...existing];
}

export function appendNewerMessages(
  existing: DispatchMessage[],
  newer: DispatchMessage[],
): DispatchMessage[] {
  if (newer.length === 0) {
    return existing;
  }
  const seen = new Set(existing.map((m) => m.id));
  const uniqueNewer = newer.filter((m) => !seen.has(m.id));
  if (uniqueNewer.length === 0) {
    return existing;
  }
  return [...existing, ...uniqueNewer];
}

export function mergeTailDispatchMessages(
  existing: DispatchMessage[],
  latestTail: DispatchMessage[],
): DispatchMessage[] {
  if (existing.length === 0) {
    return latestTail;
  }
  if (latestTail.length === 0) {
    return existing;
  }

  const existingIds = new Set(existing.map((m) => m.id));
  const hasOverlap = latestTail.some((m) => existingIds.has(m.id));
  if (!hasOverlap) {
    // Disjoint tail (e.g. >1 page of new messages since last poll): avoid leaving an invisible gap
    return latestTail;
  }

  const latestById = new Map(latestTail.map((m) => [m.id, m]));
  const updated = existing.map((m) => latestById.get(m.id) ?? m);
  const appended = latestTail.filter((m) => !existingIds.has(m.id));
  return appended.length === 0 ? updated : [...updated, ...appended];
}

export function isNearScrollBottom(
  metrics: {
    scrollTop: number;
    clientHeight: number;
    scrollHeight: number;
  },
  thresholdPx = 96,
): boolean {
  return metrics.scrollHeight - (metrics.scrollTop + metrics.clientHeight) <= thresholdPx;
}

export function buildClientPaginationMeta(
  all: DispatchMessage[],
  slice: DispatchMessage[],
): DispatchMessagePagination {
  const firstIdx =
    slice.length > 0 ? all.findIndex((m) => m.id === slice[0]!.id) : -1;
  const lastIdx =
    slice.length > 0
      ? all.findIndex((m) => m.id === slice[slice.length - 1]!.id)
      : -1;
  return {
    totalCount: all.length,
    hasMoreOlder: firstIdx > 0,
    hasMoreNewer: lastIdx >= 0 && lastIdx < all.length - 1,
    oldestCursor: slice.length > 0 ? slice[0]!.id : null,
    newestCursor: slice.length > 0 ? slice[slice.length - 1]!.id : null,
  };
}

export function buildClientSliceAroundMessage(
  all: DispatchMessage[],
  targetId: string,
  pageSize = DISPATCH_CHAT_PAGE_SIZE,
): {
  messages: DispatchMessage[];
  pagination: DispatchMessagePagination;
  targetFound: boolean;
} {
  const idx = all.findIndex((m) => m.id === targetId);
  if (idx < 0) {
    return {
      messages: [],
      pagination: {
        totalCount: all.length,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: null,
        newestCursor: null,
      },
      targetFound: false,
    };
  }
  const half = Math.floor((pageSize - 1) / 2);
  let start = Math.max(0, idx - half);
  const end = Math.min(all.length, start + pageSize);
  if (end - start < pageSize) {
    start = Math.max(0, end - pageSize);
  }
  const slice = all.slice(start, end);
  return {
    messages: slice,
    pagination: buildClientPaginationMeta(all, slice),
    targetFound: true,
  };
}
