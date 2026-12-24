import type { WorkItem, WorkItemDependency } from "@gamestudio/protocol";

const HOUR_MS = 3_600_000;
const EPS = 1e-6;

export class DependencyCycleError extends Error {
  readonly cycleIds: string[];

  constructor(cycleIds: string[], message?: string) {
    super(
      message ??
        `检测到循环依赖：${cycleIds.join(" → ")}`,
    );
    this.name = "DependencyCycleError";
    this.cycleIds = cycleIds;
  }
}

export interface CriticalPathResult {
  criticalItemIds: string[];
  criticalEdgeKeys: string[];
  totalHours: number;
  earliestStart: Record<string, number>;
  earliestFinish: Record<string, number>;
  topoOrder: string[];
}

export function resolveWorkItemDurationHours(
  item: Pick<WorkItem, "estimateHours" | "startAt" | "dueAt" | "isMilestone">,
): number {
  if (item.estimateHours != null && Number.isFinite(item.estimateHours) && item.estimateHours > 0) {
    return item.estimateHours;
  }
  if (
    item.startAt != null &&
    item.dueAt != null &&
    Number.isFinite(item.startAt) &&
    Number.isFinite(item.dueAt) &&
    item.dueAt > item.startAt
  ) {
    return Math.max(1, (item.dueAt - item.startAt) / HOUR_MS);
  }
  if (item.isMilestone) return 0;
  return 8;
}

interface NormalizedEdge {
  from: string;
  to: string;
  lag: number;
  key: string;
}

function extractCycleIds(
  remainingIds: string[],
  adj: Map<string, NormalizedEdge[]>,
  labelById: Map<string, string>,
): { cycleIds: string[]; labels: string[] } {
  const remainingSet = new Set(remainingIds);
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const dfs = (u: string): string[] | null => {
    state.set(u, 1);
    stack.push(u);
    for (const edge of adj.get(u) ?? []) {
      const v = edge.to;
      if (!remainingSet.has(v)) continue;
      const st = state.get(v) ?? 0;
      if (st === 1) {
        const idx = stack.lastIndexOf(v);
        return [...stack.slice(idx), v];
      }
      if (st === 0) {
        const found = dfs(v);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(u, 2);
    return null;
  };

  for (const id of remainingIds) {
    if ((state.get(id) ?? 0) === 0) {
      const found = dfs(id);
      if (found) {
        const unique = Array.from(new Set(found));
        return {
          cycleIds: unique,
          labels: found.map((cid) => labelById.get(cid) ?? cid),
        };
      }
    }
  }
  return {
    cycleIds: remainingIds,
    labels: remainingIds.map((cid) => labelById.get(cid) ?? cid),
  };
}

/**
 * 计算关键路径（DAG 最长路径）。
 * 依赖方向遵循 protocol：`dependsOnItemId`（上游） → `itemId`（下游）。
 */
export function computeCriticalPath(
  items: ReadonlyArray<WorkItem>,
  deps: ReadonlyArray<WorkItemDependency>,
): CriticalPathResult {
  if (items.length === 0) {
    return {
      criticalItemIds: [],
      criticalEdgeKeys: [],
      totalHours: 0,
      earliestStart: {},
      earliestFinish: {},
      topoOrder: [],
    };
  }

  const itemById = new Map<string, WorkItem>();
  const labelById = new Map<string, string>();
  const adj = new Map<string, NormalizedEdge[]>();
  const revAdj = new Map<string, NormalizedEdge[]>();
  const inDegree = new Map<string, number>();

  for (const it of items) {
    itemById.set(it.id, it);
    labelById.set(it.id, `WI-${it.number} ${it.title}`.trim());
    adj.set(it.id, []);
    revAdj.set(it.id, []);
    inDegree.set(it.id, 0);
  }

  const seenEdgeKeys = new Set<string>();
  for (const dep of deps) {
    if (dep.depType === "relates_to") continue;
    const from = dep.dependsOnItemId;
    const to = dep.itemId;
    if (!itemById.has(from) || !itemById.has(to)) continue;
    if (from === to) {
      const lbl = labelById.get(from) ?? from;
      throw new DependencyCycleError([from], `检测到循环依赖：${lbl} → ${lbl}`);
    }
    const key = `${from}->${to}`;
    const lag = Math.max(0, Number.isFinite(dep.lagHours) ? dep.lagHours : 0);
    if (seenEdgeKeys.has(key)) {
      const existing = adj.get(from)?.find((e) => e.to === to);
      if (existing && lag > existing.lag) existing.lag = lag;
      continue;
    }
    seenEdgeKeys.add(key);
    const edge: NormalizedEdge = { from, to, lag, key };
    adj.get(from)!.push(edge);
    revAdj.get(to)!.push(edge);
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const it of items) {
    if ((inDegree.get(it.id) ?? 0) === 0) queue.push(it.id);
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    for (const edge of adj.get(u) ?? []) {
      const nextDeg = (inDegree.get(edge.to) ?? 0) - 1;
      inDegree.set(edge.to, nextDeg);
      if (nextDeg === 0) queue.push(edge.to);
    }
  }

  if (topoOrder.length < items.length) {
    const visited = new Set(topoOrder);
    const remaining = items.filter((it) => !visited.has(it.id)).map((it) => it.id);
    const { cycleIds, labels } = extractCycleIds(remaining, adj, labelById);
    throw new DependencyCycleError(cycleIds, `检测到循环依赖：${labels.join(" → ")}`);
  }

  const earliestStart: Record<string, number> = {};
  const earliestFinish: Record<string, number> = {};
  const durationById: Record<string, number> = {};

  for (const id of topoOrder) {
    const dur = resolveWorkItemDurationHours(itemById.get(id)!);
    durationById[id] = dur;
    let es = 0;
    for (const incoming of revAdj.get(id) ?? []) {
      es = Math.max(es, (earliestFinish[incoming.from] ?? 0) + incoming.lag);
    }
    earliestStart[id] = es;
    earliestFinish[id] = es + dur;
  }

  let totalHours = 0;
  for (const id of topoOrder) {
    totalHours = Math.max(totalHours, earliestFinish[id] ?? 0);
  }

  const criticalNodeSet = new Set<string>();
  const criticalEdgeSet = new Set<string>();
  const backtrackQueue: string[] = [];

  for (const id of topoOrder) {
    if (Math.abs((earliestFinish[id] ?? 0) - totalHours) <= EPS) {
      criticalNodeSet.add(id);
      backtrackQueue.push(id);
    }
  }

  while (backtrackQueue.length > 0) {
    const v = backtrackQueue.shift()!;
    const esV = earliestStart[v] ?? 0;
    for (const incoming of revAdj.get(v) ?? []) {
      const candidate = (earliestFinish[incoming.from] ?? 0) + incoming.lag;
      if (Math.abs(candidate - esV) <= EPS) {
        criticalEdgeSet.add(incoming.key);
        if (!criticalNodeSet.has(incoming.from)) {
          criticalNodeSet.add(incoming.from);
          backtrackQueue.push(incoming.from);
        }
      }
    }
  }

  const topoIndex = new Map(topoOrder.map((id, idx) => [id, idx]));
  const criticalEdgeKeys = Array.from(criticalEdgeSet).sort((a, b) => {
    const [aFrom, aTo] = a.split("->");
    const [bFrom, bTo] = b.split("->");
    const fromDiff = (topoIndex.get(aFrom) ?? 0) - (topoIndex.get(bFrom) ?? 0);
    if (fromDiff !== 0) return fromDiff;
    return (topoIndex.get(aTo) ?? 0) - (topoIndex.get(bTo) ?? 0);
  });

  return {
    criticalItemIds: topoOrder.filter((id) => criticalNodeSet.has(id)),
    criticalEdgeKeys,
    totalHours,
    earliestStart,
    earliestFinish,
    topoOrder,
  };
}
