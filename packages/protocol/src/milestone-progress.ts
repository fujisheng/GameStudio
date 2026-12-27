import {
  deriveTaskLifecycleStage,
  type DeriveTaskLifecycleTicketLike,
  type TaskLifecycleStage,
  type WorkItemStatus,
} from "./work-items.js";

export interface MilestoneProgressWorkItemLike {
  id: string;
  number: number;
  title: string;
  status: WorkItemStatus;
  itemType?: string | null;
  isMilestone?: boolean;
  milestoneId?: string | null;
  parentItemId?: string | null;
  phaseName?: string | null;
  progressPct?: number | null;
  progressMode?: string | null;
  dueAt?: number | null;
  completedAt?: number | null;
  updatedAt?: number | null;
  archivedAt?: number | null;
}

export interface ResolvedMilestoneProgress {
  progressPct: number;
  doneCount: number;
  totalCount: number;
}

export interface PhaseProgressSummary {
  name: string;
  total: number;
  done: number;
  progressPct: number;
  milestoneId: string | null;
}

export interface ProjectProgressSummaryWorkItemLike
  extends MilestoneProgressWorkItemLike {
  lifecycleStage?: TaskLifecycleStage | null;
  actualStartAt?: number | null;
  hasPlan?: boolean;
  explorePlanIds?: ReadonlyArray<string>;
  reportCount?: number;
  linkedTickets?: ReadonlyArray<DeriveTaskLifecycleTicketLike>;
}

export interface ProjectProgressSummary {
  totalCount: number;
  doneCount: number;
  reviewingCount: number;
  inProgressCount: number;
  backlogCount: number;
  exceptionCount: number;
  needsYouCount: number;
  completionPct: number;
  weightedProgressPct: number;
}

/**
 * Unified project-level progress summary strictly over active (non-archived, non-canceled) items.
 * Keeps `doneCount / totalCount` (completionPct) explicitly separated from `weightedProgressPct`.
 */
export function computeProjectProgressSummary(
  items: ReadonlyArray<ProjectProgressSummaryWorkItemLike>,
): ProjectProgressSummary {
  const active = items.filter((it) => {
    if (it.archivedAt != null) return false;
    const normalized = String(it.status ?? "").trim().toLowerCase();
    return normalized !== "canceled" && normalized !== "cancelled";
  });

  let doneCount = 0;
  let reviewingCount = 0;
  let inProgressCount = 0;
  let backlogCount = 0;
  let exceptionCount = 0;
  let needsYouCount = 0;
  let pctSum = 0;

  for (const it of active) {
    const derived = deriveTaskLifecycleStage({
      status: it.status,
      lifecycleStage: it.lifecycleStage,
      actualStartAt: it.actualStartAt,
      archivedAt: it.archivedAt,
      linkedTickets: it.linkedTickets,
      hasPlan: it.hasPlan,
      explorePlanIds: it.explorePlanIds,
      reportCount: it.reportCount,
    });

    if (derived.stage === "completed") {
      doneCount += 1;
      pctSum += 100;
    } else {
      pctSum += clampProgressPct(it.progressPct);
      if (derived.stage === "reviewing") {
        reviewingCount += 1;
      } else if (derived.stage === "executing") {
        inProgressCount += 1;
      } else {
        backlogCount += 1;
      }
    }

    if (derived.exception === "blocked" || derived.exception === "failed") {
      exceptionCount += 1;
    }
    if (derived.needsYou) {
      needsYouCount += 1;
    }
  }

  const totalCount = active.length;
  return {
    totalCount,
    doneCount,
    reviewingCount,
    inProgressCount,
    backlogCount,
    exceptionCount,
    needsYouCount,
    completionPct:
      totalCount > 0 ? clampProgressPct((doneCount / totalCount) * 100) : 0,
    weightedProgressPct:
      totalCount > 0 ? clampProgressPct(pctSum / totalCount) : 0,
  };
}

export function clampProgressPct(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function isMilestoneWorkItem(
  item: Pick<MilestoneProgressWorkItemLike, "isMilestone" | "itemType">,
): boolean {
  return Boolean(item.isMilestone || item.itemType === "milestone");
}

export function selectPrimaryMilestone<T extends MilestoneProgressWorkItemLike>(
  items: ReadonlyArray<T>,
): T | null {
  const milestones = items.filter(
    (it) => it.archivedAt == null && it.status !== "canceled" && isMilestoneWorkItem(it),
  );
  if (milestones.length === 0) return null;

  const open = milestones
    .filter((it) => it.status !== "done")
    .sort((a, b) => {
      const dueA = a.dueAt ?? Number.MAX_SAFE_INTEGER;
      const dueB = b.dueAt ?? Number.MAX_SAFE_INTEGER;
      if (dueA !== dueB) return dueA - dueB;
      return a.number - b.number;
    });
  if (open.length > 0) return open[0]!;

  return (
    [...milestones].sort((a, b) => {
      const cA = a.completedAt ?? a.updatedAt ?? 0;
      const cB = b.completedAt ?? b.updatedAt ?? 0;
      if (cA !== cB) return cB - cA;
      return b.number - a.number;
    })[0] ?? null
  );
}

/**
 * Resolve milestone progress using authoritative `progressPct` first,
 * falling back to `done / total` only when `progressPct` is 0 or absent.
 */
export function resolveMilestoneProgress(
  milestone: MilestoneProgressWorkItemLike,
  allItems: ReadonlyArray<MilestoneProgressWorkItemLike>,
): ResolvedMilestoneProgress {
  const activeItems = allItems.filter(
    (it) => it.archivedAt == null && it.status !== "canceled",
  );
  const explicitChildren = activeItems.filter(
    (it) =>
      it.id !== milestone.id &&
      (it.milestoneId === milestone.id || it.parentItemId === milestone.id),
  );
  const trimmedPhase = milestone.phaseName?.trim() || "";
  const phaseChildren = trimmedPhase
    ? activeItems.filter(
        (it) =>
          it.id !== milestone.id &&
          !isMilestoneWorkItem(it) &&
          (it.phaseName?.trim() || "") === trimmedPhase,
      )
    : [];
  const scoped = explicitChildren.length > 0 ? explicitChildren : phaseChildren;
  const scopedDone = scoped.filter((it) => it.status === "done").length;
  const totalCount = scoped.length > 0 ? scoped.length : 1;
  const doneCount =
    scoped.length > 0 ? scopedDone : milestone.status === "done" ? 1 : 0;

  const rawPct = clampProgressPct(milestone.progressPct);
  let progressPct: number;
  if (milestone.status === "done") {
    progressPct = 100;
  } else if (rawPct > 0) {
    progressPct = rawPct;
  } else if (scoped.length > 0) {
    progressPct = clampProgressPct((scopedDone / scoped.length) * 100);
  } else {
    progressPct = 0;
  }

  return { progressPct, doneCount, totalCount };
}

export function resolveProjectMilestoneSummary<T extends MilestoneProgressWorkItemLike>(
  items: ReadonlyArray<T>,
): ({ item: T } & ResolvedMilestoneProgress) | null {
  const item = selectPrimaryMilestone(items);
  if (!item) return null;
  return { item, ...resolveMilestoneProgress(item, items) };
}

export function computePhaseSummaries(
  items: ReadonlyArray<MilestoneProgressWorkItemLike>,
): PhaseProgressSummary[] {
  const activeItems = items.filter(
    (it) => it.archivedAt == null && it.status !== "canceled",
  );
  const buckets = new Map<string, MilestoneProgressWorkItemLike[]>();
  for (const item of activeItems) {
    const name = item.phaseName?.trim() || "未分阶段";
    const list = buckets.get(name) ?? [];
    list.push(item);
    buckets.set(name, list);
  }

  const activeMilestones = activeItems.filter(isMilestoneWorkItem);

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b, "zh-CN"))
    .map(([name, phaseItems]) => {
      let phaseMilestones = phaseItems.filter(isMilestoneWorkItem);
      if (phaseMilestones.length === 0) {
        phaseMilestones = activeMilestones.filter((m) => m.title.trim() === name);
      }
      const phaseMilestone = selectPrimaryMilestone(phaseMilestones);
      if (phaseMilestone) {
        const resolved = resolveMilestoneProgress(phaseMilestone, activeItems);
        return {
          name,
          total: resolved.totalCount,
          done: resolved.doneCount,
          progressPct: resolved.progressPct,
          milestoneId: phaseMilestone.id,
        };
      }
      const total = phaseItems.length;
      const done = phaseItems.filter((it) => it.status === "done").length;
      return {
        name,
        total,
        done,
        progressPct: total > 0 ? clampProgressPct((done / total) * 100) : 0,
        milestoneId: null,
      };
    });
}
