import type {
  CompletedTimeBucketKey,
  Task,
} from "@gamestudio/protocol";
import type { WorkerJob } from "./api";

/** 已完成条目超过此阈值时默认收纳折叠，避免看板尾部堆积 */
export const DONE_AUTO_COLLAPSE_THRESHOLD = 3;

/** 展开的已完成列表超过此阈值时启用虚拟窗口渲染 */
export const DONE_VIRTUALIZE_THRESHOLD = 18;

/** 虚拟列表单行固定高度（px） */
export const DONE_VIRTUAL_ROW_HEIGHT = 60;

/** 虚拟列表分组标题行高度（px） */
export const DONE_VIRTUAL_HEADER_HEIGHT = 32;

export type DoneEntry =
  | { kind: "job"; id: string; timestamp: number; job: WorkerJob }
  | { kind: "dag"; id: string; timestamp: number; task: Task };

export type VirtualDoneRow =
  | {
      type: "header";
      key: string;
      bucketKey: CompletedTimeBucketKey;
      label: string;
      count: number;
      collapsed: boolean;
      height: number;
      top: number;
    }
  | {
      type: "item";
      key: string;
      bucketKey: CompletedTimeBucketKey;
      entry: DoneEntry;
      height: number;
      top: number;
    };

/** 计算扁平化分组行的垂直偏移量，便于高性能虚拟滚动 */
export function buildVirtualDoneRows(
  groups: ReadonlyArray<{
    key: CompletedTimeBucketKey;
    label: string;
    items: readonly DoneEntry[];
  }>,
  collapsedBuckets: Readonly<Record<string, boolean>>,
): { rows: VirtualDoneRow[]; totalHeight: number } {
  const rows: VirtualDoneRow[] = [];
  let cursor = 0;

  for (const group of groups) {
    const collapsed = Boolean(collapsedBuckets[group.key]);
    rows.push({
      type: "header",
      key: `hdr:${group.key}`,
      bucketKey: group.key,
      label: group.label,
      count: group.items.length,
      collapsed,
      height: DONE_VIRTUAL_HEADER_HEIGHT,
      top: cursor,
    });
    cursor += DONE_VIRTUAL_HEADER_HEIGHT;

    if (!collapsed) {
      for (const entry of group.items) {
        rows.push({
          type: "item",
          key: `${entry.kind}:${entry.id}`,
          bucketKey: group.key,
          entry,
          height: DONE_VIRTUAL_ROW_HEIGHT,
          top: cursor,
        });
        cursor += DONE_VIRTUAL_ROW_HEIGHT;
      }
    }
  }

  return { rows, totalHeight: cursor };
}

/** 计算当前滚动视口内应渲染的虚拟行区间（含上下 overscan） */
export function sliceVirtualDoneRows(
  rows: readonly VirtualDoneRow[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 4,
): VirtualDoneRow[] {
  if (rows.length === 0) return [];
  const effectiveViewport = viewportHeight > 0 ? viewportHeight : 440;
  const minY = Math.max(0, scrollTop);
  const maxY = scrollTop + effectiveViewport;

  let startIdx = 0;
  while (
    startIdx < rows.length &&
    rows[startIdx]!.top + rows[startIdx]!.height < minY
  ) {
    startIdx += 1;
  }

  let endIdx = startIdx;
  while (endIdx < rows.length && rows[endIdx]!.top <= maxY) {
    endIdx += 1;
  }

  const from = Math.max(0, startIdx - overscan);
  const to = Math.min(rows.length, endIdx + overscan);
  return rows.slice(from, to);
}

/** 格式化相对时间（简明中文） */
export function formatRelativeTimeZh(ts: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  try {
    return new Date(ts).toLocaleDateString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return `${diffDay} 天前`;
  }
}

/** 构造短标识符（如 Linear 风格编号） */
export function formatShortTaskId(id: string): string {
  const trimmed = id.trim();
  if (trimmed.length <= 12) return trimmed;
  const parts = trimmed.split("-");
  if (parts.length >= 2) {
    return `${parts[0]}-${parts[parts.length - 1]!.slice(0, 6)}`;
  }
  return trimmed.slice(0, 10);
}

/** 搜索关键词匹配 WorkerJob */
export function matchesJobSearch(job: WorkerJob, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    job.taskTitle.toLowerCase().includes(q) ||
    job.roleLabel.toLowerCase().includes(q) ||
    job.id.toLowerCase().includes(q) ||
    job.agentId.toLowerCase().includes(q) ||
    (job.blockedReason ?? "").toLowerCase().includes(q) ||
    (job.lastError ?? "").toLowerCase().includes(q) ||
    (job.resultSummary ?? "").toLowerCase().includes(q)
  );
}

/** 搜索关键词匹配 DAG Task */
export function matchesDagTaskSearch(task: Task, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    task.title.toLowerCase().includes(q) ||
    task.id.toLowerCase().includes(q) ||
    task.statusSummary.toLowerCase().includes(q) ||
    task.priority.toLowerCase().includes(q)
  );
}
