import type { WorkItem } from "@gamestudio/protocol";

const FOCUS_LABELS = new Set(["重点", "focus"]);

const PRIORITY_RANK: Record<string, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

const STATUS_RANK: Record<string, number> = {
  needs_you: 0,
  in_progress: 1,
  blocked: 2,
  waiting: 3,
  planned: 4,
};

export function isFocusWorkItem(item: Pick<WorkItem, "labels">): boolean {
  if (!Array.isArray(item.labels)) return false;
  return item.labels.some((raw) => FOCUS_LABELS.has(raw.trim().toLowerCase()));
}

export function formatWorkItemKey(item: Pick<WorkItem, "number">): string {
  return `WI-${item.number}`;
}

export function selectKeyTasks(
  items: ReadonlyArray<WorkItem>,
  now = Date.now(),
  limit = 5,
): WorkItem[] {
  if (limit <= 0) return [];
  const candidates = items.filter(
    (it) =>
      it.archivedAt == null &&
      it.status !== "done" &&
      it.status !== "canceled",
  );

  // Use `now` to break ties toward overdue/soon items naturally (ascending dueAt handles both)
  void now;

  return candidates
    .slice()
    .sort((a, b) => {
      const focusA = isFocusWorkItem(a) ? 0 : 1;
      const focusB = isFocusWorkItem(b) ? 0 : 1;
      if (focusA !== focusB) return focusA - focusB;

      const needsA = a.status === "needs_you" ? 0 : 1;
      const needsB = b.status === "needs_you" ? 0 : 1;
      if (needsA !== needsB) return needsA - needsB;

      const prioA = PRIORITY_RANK[a.priority] ?? 9;
      const prioB = PRIORITY_RANK[b.priority] ?? 9;
      if (prioA !== prioB) return prioA - prioB;

      const stA = STATUS_RANK[a.status] ?? 9;
      const stB = STATUS_RANK[b.status] ?? 9;
      if (stA !== stB) return stA - stB;

      const dueA = a.dueAt ?? Number.POSITIVE_INFINITY;
      const dueB = b.dueAt ?? Number.POSITIVE_INFINITY;
      if (dueA !== dueB) return dueA - dueB;

      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    })
    .slice(0, limit);
}
