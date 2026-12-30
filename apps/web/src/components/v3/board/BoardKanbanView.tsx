import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deriveTaskLifecycleStage,
  type DerivedTaskLifecycle,
  type Task,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import type { WorkerJob } from "../../../lib/api";
import { StudioIcon } from "../../icons";
import { ActionSheet } from "../../ui/ActionSheet";
import { QuietTabs } from "../../ui/QuietTabs";
import { useIsCompactViewport } from "../../ui/Sheet";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { WorkItemCard } from "../../board/WorkItemCard";
import "../../../styles/v3/mobile-workbench.css";

export type KanbanLifecycleColumnKey =
  | "backlog"
  | "executing"
  | "reviewing"
  | "completed";

export interface KanbanLifecycleColumnDef {
  key: KanbanLifecycleColumnKey;
  title: string;
  tone: StatusDotTone;
  targetWorkItemStatus: WorkItemStatus;
  targetLifecycleStage: TaskLifecycleStage;
  allowCreate: boolean;
}

export const KANBAN_LIFECYCLE_COLUMNS: ReadonlyArray<KanbanLifecycleColumnDef> = [
  {
    key: "backlog",
    title: "待办",
    tone: "neutral",
    targetWorkItemStatus: "planned",
    targetLifecycleStage: "backlog",
    allowCreate: true,
  },
  {
    key: "executing",
    title: "进行中",
    tone: "accent",
    targetWorkItemStatus: "in_progress",
    targetLifecycleStage: "executing",
    allowCreate: true,
  },
  {
    key: "reviewing",
    title: "待审阅",
    tone: "info",
    targetWorkItemStatus: "in_progress",
    targetLifecycleStage: "reviewing",
    allowCreate: false,
  },
  {
    key: "completed",
    title: "已完成",
    tone: "success",
    targetWorkItemStatus: "done",
    targetLifecycleStage: "completed",
    allowCreate: false,
  },
];

export function mapLifecycleStageToColumn(
  stage: TaskLifecycleStage,
): KanbanLifecycleColumnKey {
  if (stage === "backlog" || stage === "planning") return "backlog";
  if (stage === "executing") return "executing";
  if (stage === "reviewing") return "reviewing";
  return "completed";
}

export function deriveWorkItemLifecycle(
  item: WorkItem,
  linkedJobs?: ReadonlyArray<Pick<WorkerJob, "status" | "ticketStatus" | "blockedReason">>,
): DerivedTaskLifecycle {
  const linkedTickets =
    item.linkedTickets && item.linkedTickets.length > 0
      ? item.linkedTickets
      : linkedJobs?.map((j) => ({
          status: j.status,
          ticketStatus: j.ticketStatus ?? null,
          dependencyBlocked: j.blockedReason ?? null,
        }));
  return deriveTaskLifecycleStage({
    status: item.status,
    lifecycleStage: item.lifecycleStage,
    actualStartAt: item.actualStartAt,
    archivedAt: item.archivedAt,
    needsYouPayload: item.needsYouPayload,
    linkedTickets,
    hasPlan: item.hasPlan,
    explorePlanIds: item.explorePlanIds,
    reportCount: item.reportCount,
  });
}

export function mapWorkItemToLifecycleColumn(
  item: WorkItem,
  linkedJobs?: ReadonlyArray<Pick<WorkerJob, "status" | "ticketStatus" | "blockedReason">>,
): KanbanLifecycleColumnKey {
  return mapLifecycleStageToColumn(deriveWorkItemLifecycle(item, linkedJobs).stage);
}

export function mapJobToLifecycleColumn(
  job: Pick<WorkerJob, "status" | "ticketStatus" | "blockedReason">,
): KanbanLifecycleColumnKey {
  const derived = deriveTaskLifecycleStage({
    standaloneTicketStatus: job.ticketStatus ?? null,
    standaloneJobStatus: job.status,
    dependencyBlocked: job.blockedReason ?? null,
  });
  return mapLifecycleStageToColumn(derived.stage);
}

export function mapDagTaskToLifecycleColumn(status: string): KanbanLifecycleColumnKey {
  const derived = deriveTaskLifecycleStage({ legacyTaskStatus: status });
  return mapLifecycleStageToColumn(derived.stage);
}

export function sortLifecycleColumnWorkItems(
  items: ReadonlyArray<WorkItem>,
  linkedJobsByWorkItemId?: Map<string, WorkerJob[]>,
): WorkItem[] {
  return items
    .map((item, idx) => {
      const derived = deriveWorkItemLifecycle(item, linkedJobsByWorkItemId?.get(item.id));
      const rank = derived.needsYou
        ? 0
        : derived.exception === "blocked" || derived.exception === "failed"
          ? 1
          : 2;
      return { item, idx, rank };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
    .map((entry) => entry.item);
}

// Backward-compatible legacy 5-column exports (kept for untouched v3/board/index.ts), with dead mappings fixed.
export type KanbanFiveColumnKey =
  | "planned"
  | "in_progress"
  | "needs_you"
  | "waiting_blocked"
  | "done";

export interface KanbanFiveColumnDef {
  key: KanbanFiveColumnKey;
  title: string;
  tone: StatusDotTone;
  targetWorkItemStatus: WorkItemStatus;
}

export const KANBAN_FIVE_COLUMNS: ReadonlyArray<KanbanFiveColumnDef> = [
  { key: "planned", title: "待办", tone: "neutral", targetWorkItemStatus: "planned" },
  { key: "in_progress", title: "进行中", tone: "accent", targetWorkItemStatus: "in_progress" },
  { key: "needs_you", title: "待我拍板", tone: "warning", targetWorkItemStatus: "needs_you" },
  { key: "waiting_blocked", title: "阻塞/等待", tone: "danger", targetWorkItemStatus: "blocked" },
  { key: "done", title: "已完成", tone: "success", targetWorkItemStatus: "done" },
];

export function mapWorkItemToFiveColumn(status: WorkItemStatus): KanbanFiveColumnKey {
  if (status === "planned") return "planned";
  if (status === "in_progress") return "in_progress";
  if (status === "needs_you") return "needs_you";
  if (status === "waiting" || status === "blocked") return "waiting_blocked";
  return "done";
}

export function mapJobToFiveColumn(status: string): KanbanFiveColumnKey {
  const s = status.trim().toLowerCase();
  if (s === "waiting_deps" || s === "queued" || s === "pending") return "planned";
  if (s === "starting" || s === "running" || s === "ready_to_merge" || s === "merging") {
    return "in_progress";
  }
  if (s === "needs_input" || s === "waiting_human" || s === "merge_blocked") {
    return "needs_you";
  }
  if (
    s === "failed" ||
    s === "blocked" ||
    s === "stopped" ||
    s === "interrupted" ||
    s === "aborted"
  ) {
    return "waiting_blocked";
  }
  return "done";
}

export function mapDagTaskToFiveColumn(status: string): KanbanFiveColumnKey {
  const s = status.trim().toLowerCase();
  if (s === "backlog" || s === "queued" || s === "todo" || s === "planned" || s === "ready") {
    return "planned";
  }
  if (s === "in_progress" || s === "running") return "in_progress";
  if (
    s === "in_review" ||
    s === "changes_requested" ||
    s === "needs_review" ||
    s === "waiting_approval"
  ) {
    return "needs_you";
  }
  if (s === "blocked" || s === "failed") return "waiting_blocked";
  return "done";
}

export interface BoardKanbanViewProps {
  workItems: ReadonlyArray<WorkItem>;
  jobs: ReadonlyArray<WorkerJob>;
  dagTasks: ReadonlyArray<Task>;
  linkedJobsByWorkItemId?: Map<string, WorkerJob[]>;
  currentMemberId?: string | null;
  projectNameById?: ReadonlyMap<string, string>;
  searchQuery?: string;
  expandLinkedTickets?: boolean;
  onOpenWorkItem: (itemId: string) => void;
  onOpenWorkItemInDock?: (itemId: string) => void;
  onOpenWorkItemReport?: (itemId: string) => void;
  onFocusNeedsYou?: (itemId: string) => void;
  onOpenJob: (jobId: string) => void;
  onOpenDagTask: (taskId: string) => void;
  onQuickDispatchWorkItem?: (item: WorkItem) => void;
  onOpenWorkItemDiscussion?: (item: WorkItem) => void;
  onClaimWorkItem?: (item: WorkItem) => void;
  onCompleteWorkItem?: (item: WorkItem) => void;
  onArchiveWorkItem?: (item: WorkItem) => void;
  onMoveWorkItemStatus?: (item: WorkItem, nextStatus: WorkItemStatus) => void;
  onMoveWorkItemStage?: (
    item: WorkItem,
    nextStatus: WorkItemStatus,
    nextStage: TaskLifecycleStage,
  ) => void;
  onRequestCreateInColumn?: (col: KanbanLifecycleColumnKey) => void;
  isJobCompletionUnread?: (job: WorkerJob) => boolean;
}

const DONE_VIRTUAL_THRESHOLD = 18;
const DONE_PREVIEW_LIMIT = 5;

type CompletedPreviewEntry =
  | { kind: "work_item"; ts: number; item: WorkItem }
  | { kind: "job"; ts: number; job: WorkerJob }
  | { kind: "dag"; ts: number; task: Task };

function getWorkItemRecency(item: WorkItem): number {
  return item.completedAt ?? item.updatedAt ?? item.createdAt ?? 0;
}

function getJobRecency(job: WorkerJob): number {
  return job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0;
}

function getDagTaskRecency(task: Task): number {
  return task.updatedAt ?? task.createdAt ?? 0;
}

export function BoardKanbanView({
  workItems,
  jobs,
  dagTasks,
  linkedJobsByWorkItemId,
  currentMemberId,
  projectNameById,
  searchQuery,
  expandLinkedTickets = false,
  onOpenWorkItem,
  onOpenWorkItemInDock,
  onOpenWorkItemReport,
  onFocusNeedsYou,
  onOpenJob,
  onOpenDagTask,
  onQuickDispatchWorkItem,
  onOpenWorkItemDiscussion,
  onClaimWorkItem,
  onCompleteWorkItem,
  onArchiveWorkItem,
  onMoveWorkItemStatus,
  onMoveWorkItemStage,
  onRequestCreateInColumn,
  isJobCompletionUnread,
}: BoardKanbanViewProps) {
  const isCompactViewport = useIsCompactViewport();
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<KanbanLifecycleColumnKey | null>(null);
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [mobileLane, setMobileLane] = useState<KanbanLifecycleColumnKey | null>(null);
  const [mobileBoardMode, setMobileBoardMode] = useState<"kanban" | "timeline">("kanban");
  const [mobileMoveItem, setMobileMoveItem] = useState<WorkItem | null>(null);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollTrackRef = useRef<HTMLDivElement | null>(null);
  const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const syncScrollEdges = useCallback(() => {
    const el = scrollTrackRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useEffect(() => {
    syncScrollEdges();
    const el = scrollTrackRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncScrollEdges());
    ro.observe(el);
    return () => ro.disconnect();
  }, [doneExpanded, mobileLane, syncScrollEdges, workItems.length, jobs.length, dagTasks.length]);

  const linkedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!expandLinkedTickets && linkedJobsByWorkItemId) {
      for (const list of linkedJobsByWorkItemId.values()) {
        for (const j of list) ids.add(j.id);
      }
    }
    return ids;
  }, [expandLinkedTickets, linkedJobsByWorkItemId]);

  const columns = useMemo(() => {
    const buckets: Record<
      KanbanLifecycleColumnKey,
      { workItems: WorkItem[]; jobs: WorkerJob[]; dagTasks: Task[] }
    > = {
      backlog: { workItems: [], jobs: [], dagTasks: [] },
      executing: { workItems: [], jobs: [], dagTasks: [] },
      reviewing: { workItems: [], jobs: [], dagTasks: [] },
      completed: { workItems: [], jobs: [], dagTasks: [] },
    };

    for (const wi of workItems) {
      if (wi.archivedAt != null) continue;
      buckets[mapWorkItemToLifecycleColumn(wi, linkedJobsByWorkItemId?.get(wi.id))].workItems.push(wi);
    }
    for (const job of jobs) {
      if (!expandLinkedTickets && linkedIds.has(job.id)) continue;
      buckets[mapJobToLifecycleColumn(job)].jobs.push(job);
    }
    for (const task of dagTasks) {
      buckets[mapDagTaskToLifecycleColumn(task.status)].dagTasks.push(task);
    }
    buckets.backlog.workItems = sortLifecycleColumnWorkItems(
      buckets.backlog.workItems,
      linkedJobsByWorkItemId,
    );
    buckets.executing.workItems = sortLifecycleColumnWorkItems(
      buckets.executing.workItems,
      linkedJobsByWorkItemId,
    );
    buckets.reviewing.workItems = sortLifecycleColumnWorkItems(
      buckets.reviewing.workItems,
      linkedJobsByWorkItemId,
    );
    buckets.completed.workItems.sort((a, b) => getWorkItemRecency(b) - getWorkItemRecency(a));
    buckets.completed.jobs.sort((a, b) => getJobRecency(b) - getJobRecency(a));
    buckets.completed.dagTasks.sort((a, b) => getDagTaskRecency(b) - getDagTaskRecency(a));
    return buckets;
  }, [dagTasks, expandLinkedTickets, jobs, linkedIds, linkedJobsByWorkItemId, workItems]);

  const completedTotalCount =
    columns.completed.workItems.length +
    columns.completed.jobs.length +
    columns.completed.dagTasks.length;
  const visibleColumns = useMemo(
    () =>
      completedTotalCount > 0
        ? KANBAN_LIFECYCLE_COLUMNS
        : KANBAN_LIFECYCLE_COLUMNS.filter((col) => col.key !== "completed"),
    [completedTotalCount],
  );
  const defaultMobileLane = useMemo<KanbanLifecycleColumnKey>(() => {
    const execCount =
      columns.executing.workItems.length +
      columns.executing.jobs.length +
      columns.executing.dagTasks.length;
    if (execCount > 0) return "executing";
    for (const col of KANBAN_LIFECYCLE_COLUMNS) {
      const cnt =
        columns[col.key].workItems.length +
        columns[col.key].jobs.length +
        columns[col.key].dagTasks.length;
      if (cnt > 0) return col.key;
    }
    return "executing";
  }, [columns]);
  const effectiveMobileLane: KanbanLifecycleColumnKey =
    mobileLane && (mobileLane !== "completed" || completedTotalCount > 0)
      ? mobileLane
      : defaultMobileLane;

  const mobileLaneLabels: Readonly<Record<KanbanLifecycleColumnKey, string>> = {
    backlog: "待开始",
    executing: "进行中",
    reviewing: "待审阅",
    completed: "已完成",
  };

  const handleMobileMove = (item: WorkItem, targetCol: KanbanLifecycleColumnDef) => {
    if (mapWorkItemToLifecycleColumn(item, linkedJobsByWorkItemId?.get(item.id)) === targetCol.key) {
      return;
    }
    if (onMoveWorkItemStage) {
      onMoveWorkItemStage(item, targetCol.targetWorkItemStatus, targetCol.targetLifecycleStage);
    } else if (onMoveWorkItemStatus) {
      onMoveWorkItemStatus(item, targetCol.targetWorkItemStatus);
    }
  };

  const handleDrop = (col: KanbanLifecycleColumnDef) => {
    setDragOverCol(null);
    if (!draggingItemId || (!onMoveWorkItemStage && !onMoveWorkItemStatus)) return;
    const item = workItems.find((w) => w.id === draggingItemId);
    setDraggingItemId(null);
    if (!item) return;
    if (mapWorkItemToLifecycleColumn(item, linkedJobsByWorkItemId?.get(item.id)) === col.key) {
      return;
    }
    if (onMoveWorkItemStage) {
      onMoveWorkItemStage(item, col.targetWorkItemStatus, col.targetLifecycleStage);
    } else if (onMoveWorkItemStatus) {
      onMoveWorkItemStatus(item, col.targetWorkItemStatus);
    }
  };

  if (isCompactViewport) {
    const activeColDef =
      KANBAN_LIFECYCLE_COLUMNS.find((c) => c.key === effectiveMobileLane) ??
      KANBAN_LIFECYCLE_COLUMNS[1]!;
    const activeBucket = columns[activeColDef.key];
    const activeTotalCount =
      activeBucket.workItems.length +
      activeBucket.jobs.length +
      activeBucket.dagTasks.length;
    const timelineItems = workItems
      .filter((w) => w.archivedAt == null)
      .slice()
      .sort((a, b) => (a.startAt ?? a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.startAt ?? b.dueAt ?? Number.MAX_SAFE_INTEGER));
    const timelineGroups = Array.from(
      timelineItems.reduce((acc, wi) => {
        const key = wi.phaseName?.trim() || "未排期任务";
        const list = acc.get(key) ?? [];
        list.push(wi);
        acc.set(key, list);
        return acc;
      }, new Map<string, WorkItem[]>()),
    );
    const moveCurrentKey = mobileMoveItem
      ? mapWorkItemToLifecycleColumn(
          mobileMoveItem,
          linkedJobsByWorkItemId?.get(mobileMoveItem.id),
        )
      : null;

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] pb-1.5">
          <div
            data-testid="kanban-mobile-lane-filter"
            aria-label="移动端看板列筛选"
            className="gs-v3-no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          >
            {KANBAN_LIFECYCLE_COLUMNS.map((col) => {
              const cnt =
                columns[col.key].workItems.length +
                columns[col.key].jobs.length +
                columns[col.key].dagTasks.length;
              const active = mobileBoardMode === "kanban" && effectiveMobileLane === col.key;
              return (
                <button
                  key={col.key}
                  type="button"
                  data-testid={`kanban-mobile-lane-${col.key}`}
                  data-active={active ? "true" : "false"}
                  aria-pressed={active}
                  onClick={() => {
                    setMobileBoardMode("kanban");
                    setMobileLane(col.key);
                  }}
                  className="gs-mob-wb-lane-tab"
                >
                  <span>{mobileLaneLabels[col.key]}</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            data-testid="kanban-mobile-view-toggle"
            data-view-mode={mobileBoardMode}
            onClick={() =>
              setMobileBoardMode((prev) => (prev === "kanban" ? "timeline" : "kanban"))
            }
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name={mobileBoardMode === "kanban" ? "gantt-chart" : "kanban"} size="xs" />
            <span>{mobileBoardMode === "kanban" ? "时间轴" : "看板"}</span>
          </button>
        </div>

        {mobileBoardMode === "timeline" ? (
          <div
            data-testid="kanban-mobile-timeline-view"
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4"
          >
            {timelineGroups.length === 0 ? (
              <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] px-4 py-8 text-center text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无日程任务
              </div>
            ) : (
              timelineGroups.map(([phaseName, items]) => {
                const doneCount = items.filter((i) => i.status === "done").length;
                const pct = Math.round((doneCount / Math.max(1, items.length)) * 100);
                return (
                  <section
                    key={phaseName}
                    className="flex flex-col gap-2 rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        {phaseName}
                      </h3>
                      <span className="font-mono text-[12px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {pct}% · {doneCount}/{items.length}
                      </span>
                    </div>
                    <div className="gs-mob-proj-progress-track">
                      <div
                        className="gs-mob-proj-progress-fill"
                        data-complete={pct >= 100 ? "true" : "false"}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="divide-y divide-[var(--border,var(--gs-border))]">
                      {items.map((wi) => (
                        <button
                          key={wi.id}
                          type="button"
                          onClick={() => onOpenWorkItem(wi.id)}
                          className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent py-2 text-left"
                        >
                          <StatusDot
                            tone={wi.status === "done" ? "success" : wi.status === "blocked" ? "danger" : "accent"}
                            size={6}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                              {wi.title}
                            </div>
                            <div className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                              WI-{wi.number}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })
            )}
          </div>
        ) : (
          <section
            data-testid={`kanban-column-${activeColDef.key}`}
            data-mobile-single-lane="true"
            className="gs-v2-board-column flex min-h-0 flex-1 flex-col gap-[14px] overflow-y-auto pb-4"
          >
            {activeTotalCount === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[var(--border,var(--gs-border))] px-4 py-10 text-center text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无卡片
              </div>
            ) : null}

            {activeBucket.workItems.map((wi) => {
              const derived = deriveWorkItemLifecycle(wi, linkedJobsByWorkItemId?.get(wi.id));
              const isBlocked =
                wi.status === "blocked" ||
                derived.exception === "blocked" ||
                derived.exception === "failed";
              return (
                <article
                  key={wi.id}
                  data-testid={`kanban-work-item-card-${wi.id}`}
                  className="gs-mob-wb-card"
                >
                  <button
                    type="button"
                    onClick={() => onOpenWorkItem(wi.id)}
                    className="flex w-full flex-col items-stretch overflow-hidden gap-2 border-0 bg-transparent p-0 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                      <StatusDot
                        tone={isBlocked ? "danger" : derived.needsYou ? "warning" : activeColDef.tone}
                        size={6}
                      />
                      <span className="font-mono">WI-{wi.number}</span>
                      {projectNameById?.get(wi.projectId) ? (
                        <>
                          <span aria-hidden="true" className="opacity-50">·</span>
                          <span className="truncate">{projectNameById.get(wi.projectId)}</span>
                        </>
                      ) : null}
                      {isBlocked ? (
                        <span className="text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                          · 阻塞
                        </span>
                      ) : null}
                    </div>
                    <h3 className="m-0 text-[14px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                      {wi.title}
                    </h3>
                  </button>
                  {onMoveWorkItemStage || onMoveWorkItemStatus ? (
                    <div className="flex items-center justify-end border-t border-[var(--border,var(--gs-border))] pt-2">
                      <button
                        type="button"
                        data-testid={`kanban-mobile-move-${wi.id}`}
                        onClick={() => setMobileMoveItem(wi)}
                        className="gs-mob-wb-move-btn"
                      >
                        <StudioIcon name="arrow-up-down" size="xs" />
                        <span>流转状态</span>
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })}

            {activeBucket.jobs.map((job) => (
              <button
                key={job.id}
                type="button"
                data-testid={`kanban-job-card-${job.id}`}
                onClick={() => onOpenJob(job.id)}
                className="gs-mob-wb-card border-0 text-left"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StudioIcon name="terminal" size="xs" />
                  <span className="truncate">{job.roleLabel || "执行工单"}</span>
                </div>
                <div className="text-[14px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                  {job.taskTitle}
                </div>
              </button>
            ))}

            {activeBucket.dagTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                data-testid={`kanban-dag-card-${task.id}`}
                onClick={() => onOpenDagTask(task.id)}
                className="gs-mob-wb-card border-0 text-left"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StudioIcon name="git-branch" size="xs" />
                  <span className="truncate">DAG 任务</span>
                </div>
                <div className="text-[14px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                  {task.title}
                </div>
              </button>
            ))}
          </section>
        )}

        <ActionSheet
          open={mobileMoveItem != null}
          onClose={() => setMobileMoveItem(null)}
          title={mobileMoveItem ? `流转「${mobileMoveItem.title}」` : "流转状态"}
          testId="kanban-mobile-move-sheet"
          items={KANBAN_LIFECYCLE_COLUMNS.map((col) => {
            const isCurrent = moveCurrentKey === col.key;
            return {
              id: col.key,
              label: isCurrent
                ? `${mobileLaneLabels[col.key]}（当前）`
                : `移至${mobileLaneLabels[col.key]}`,
              testId: `kanban-mobile-move-option-${col.key}`,
              disabled: isCurrent,
              onSelect: () => {
                if (!mobileMoveItem || isCurrent) return;
                handleMobileMove(mobileMoveItem, col);
              },
            };
          })}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {/* Mobile lane selector (kept for md/sm CSS fallback on desktop-sized narrow containers) */}
      <QuietTabs
        variant="underline"
        height="compact"
        testId="kanban-mobile-lane-filter"
        ariaLabel="移动端看板列筛选"
        className="overflow-x-auto pb-0.5 md:hidden"
        value={effectiveMobileLane}
        onChange={(next) => setMobileLane(next as KanbanLifecycleColumnKey)}
        items={visibleColumns.map((col) => ({
          value: col.key,
          label: col.title,
          count:
            columns[col.key].workItems.length +
            columns[col.key].jobs.length +
            columns[col.key].dagTasks.length,
        }))}
      />

      <div
        ref={scrollWrapRef}
        data-can-scroll-left={scrollEdges.left ? "true" : "false"}
        data-can-scroll-right={scrollEdges.right ? "true" : "false"}
        className="gs-v2-board-scroll-wrap flex min-h-0 flex-1 flex-col"
      >
      <div
        ref={scrollTrackRef}
        onScroll={syncScrollEdges}
        data-kanban-cols={completedTotalCount > 0 ? "4" : "3"}
        className="gs-v2-board-scroll min-h-0 flex-1"
      >
        {visibleColumns.map((col) => {
          const bucket = columns[col.key];
          const totalCount =
            bucket.workItems.length + bucket.jobs.length + bucket.dagTasks.length;
          const isDone = col.key === "completed";
          const shouldSliceDone = isDone && !doneExpanded && totalCount > DONE_PREVIEW_LIMIT;
          const hiddenCount = shouldSliceDone ? totalCount - DONE_PREVIEW_LIMIT : 0;
          const useVirtualContainer = isDone && doneExpanded && totalCount > DONE_VIRTUAL_THRESHOLD;
          const previewEntries: CompletedPreviewEntry[] = shouldSliceDone
            ? [
                ...bucket.workItems.map((item) => ({
                  kind: "work_item" as const,
                  ts: getWorkItemRecency(item),
                  item,
                })),
                ...bucket.jobs.map((job) => ({
                  kind: "job" as const,
                  ts: getJobRecency(job),
                  job,
                })),
                ...bucket.dagTasks.map((task) => ({
                  kind: "dag" as const,
                  ts: getDagTaskRecency(task),
                  task,
                })),
              ]
                .sort((a, b) => b.ts - a.ts)
                .slice(0, DONE_PREVIEW_LIMIT)
            : [];
          const visibleWorkItems = shouldSliceDone
            ? previewEntries
                .filter((e): e is Extract<CompletedPreviewEntry, { kind: "work_item" }> => e.kind === "work_item")
                .map((e) => e.item)
            : bucket.workItems;
          const visibleJobs = shouldSliceDone
            ? previewEntries
                .filter((e): e is Extract<CompletedPreviewEntry, { kind: "job" }> => e.kind === "job")
                .map((e) => e.job)
            : bucket.jobs;
          const visibleDagTasks = shouldSliceDone
            ? previewEntries
                .filter((e): e is Extract<CompletedPreviewEntry, { kind: "dag" }> => e.kind === "dag")
                .map((e) => e.task)
            : bucket.dagTasks;

          return (
            <section
              key={col.key}
              data-testid={`kanban-column-${col.key}`}
              data-drag-over={dragOverCol === col.key ? "true" : undefined}
              onDragOver={(e) => {
                if (!draggingItemId) return;
                e.preventDefault();
                setDragOverCol(col.key);
              }}
              onDragLeave={() => {
                if (dragOverCol === col.key) setDragOverCol(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(col);
              }}
              className="gs-v2-board-column gs-squircle group/col min-h-[260px]"
            >
              <div className="gs-v2-board-column-header">
                <div className="flex min-w-0 items-center gap-2">
                  {/* status-signal-system: done column header MUST NOT render .gs-dot-success */}
                  {isDone ? (
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        col.key === "executing"
                          ? "bg-[var(--status-in-progress,var(--gs-warning))]"
                          : col.key === "reviewing"
                            ? "bg-[var(--info,var(--gs-accent))]"
                            : "bg-[var(--faint-foreground,var(--gs-text-subtle))]"
                      }`}
                    />
                  )}
                  <h3 className="truncate text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                    {col.title}
                  </h3>
                  <span className="shrink-0 text-[12px] leading-4 tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {totalCount}
                  </span>
                </div>
                {onRequestCreateInColumn && col.allowCreate ? (
                  <button
                    type="button"
                    aria-label={`在${col.title}新建工作项`}
                    onClick={() => onRequestCreateInColumn(col.key)}
                    className="inline-flex h-[24px] w-[24px] items-center justify-center rounded-[6px] border-0 text-[var(--muted-foreground,var(--gs-text-muted))] opacity-0 transition-opacity hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] group-hover/col:opacity-100 focus-visible:opacity-100"
                  >
                    <StudioIcon name="plus" size="xs" />
                  </button>
                ) : null}
              </div>

              <div
                data-testid={useVirtualContainer ? "kanban-done-virtual-viewport" : undefined}
                className={`flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto overscroll-y-auto ${
                  useVirtualContainer ? "max-h-[560px]" : ""
                }`}
              >
                {totalCount === 0 ? (
                  <div className="rounded-[10px] border border-dashed border-[var(--border,var(--gs-border))] px-4 py-10 text-center text-[12px] leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    暂无卡片
                  </div>
                ) : null}

                {visibleWorkItems.map((wi) => (
                  <WorkItemCard
                    key={wi.id}
                    item={wi}
                    projectName={projectNameById?.get(wi.projectId)}
                    linkedJobs={linkedJobsByWorkItemId?.get(wi.id) ?? []}
                    currentMemberId={currentMemberId}
                    searchQuery={searchQuery}
                    onOpen={onOpenWorkItem}
                    onOpenInDock={onOpenWorkItemInDock}
                    onOpenReport={onOpenWorkItemReport}
                    onFocusNeedsYou={onFocusNeedsYou}
                    onClaim={onClaimWorkItem}
                    onComplete={onCompleteWorkItem}
                    onArchive={onArchiveWorkItem}
                    onStageChange={onMoveWorkItemStage}
                    onOpenJob={(job) => onOpenJob(job.id)}
                    onQuickDispatch={onQuickDispatchWorkItem}
                    onOpenDiscussion={onOpenWorkItemDiscussion}
                    draggable={Boolean(onMoveWorkItemStage || onMoveWorkItemStatus)}
                    onDragStart={(_, item) => setDraggingItemId(item.id)}
                  />
                ))}

                {visibleJobs.map((job) => {
                  const running = job.status === "running" || job.status === "starting";
                  const doneUnread =
                    isDone && (isJobCompletionUnread?.(job) ?? false);
                  return (
                    <button
                      key={job.id}
                      type="button"
                      data-testid={`kanban-job-card-${job.id}`}
                      onClick={() => onOpenJob(job.id)}
                      className="gs-v2-board-card gs-squircle flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-2.5 text-left"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <StudioIcon name="terminal" size="xs" className="shrink-0" />
                          <span className="truncate">{job.roleLabel || "执行工单"}</span>
                          {projectNameById?.get(job.projectId) ? (
                            <>
                              <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
                              <span
                                data-testid="work-item-project-badge"
                                className="max-w-[96px] shrink-0 truncate text-[var(--muted-foreground)]"
                              >
                                {projectNameById.get(job.projectId)}
                              </span>
                            </>
                          ) : null}
                        </span>
                        {running ? (
                          <span className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]" />
                        ) : doneUnread ? (
                          <span className="gs-dot-success h-1.5 w-1.5 shrink-0 rounded-full" />
                        ) : null}
                      </div>
                      <div className="gs-v2-board-card-title line-clamp-2 text-[14px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                        {job.taskTitle}
                      </div>
                    </button>
                  );
                })}

                {visibleDagTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    data-testid={`kanban-dag-card-${task.id}`}
                    onClick={() => onOpenDagTask(task.id)}
                    className="gs-v2-board-card gs-squircle flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-2.5 text-left"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <StudioIcon name="git-branch" size="xs" />
                      <span className="truncate">DAG 任务</span>
                    </div>
                    <div className="gs-v2-board-card-title line-clamp-2 text-[14px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                      {task.title}
                    </div>
                  </button>
                ))}

                {shouldSliceDone && hiddenCount > 0 ? (
                  <button
                    type="button"
                    data-testid="kanban-done-expand-button"
                    onClick={() => setDoneExpanded(true)}
                    className="mt-1 inline-flex h-[32px] w-full shrink-0 items-center justify-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <StudioIcon name="chevron-down" size="xs" aria-hidden />
                    <span className="tabular-nums">展开查看更多（还有 {hiddenCount} 项）</span>
                  </button>
                ) : isDone && doneExpanded && totalCount > DONE_PREVIEW_LIMIT ? (
                  <button
                    type="button"
                    data-testid="kanban-done-collapse-button"
                    onClick={() => setDoneExpanded(false)}
                    className="mt-1 inline-flex h-[32px] w-full shrink-0 items-center justify-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <StudioIcon name="chevron-down" size="xs" className="rotate-180" aria-hidden />
                    <span>收起（仅显示前 {DONE_PREVIEW_LIMIT} 项）</span>
                  </button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
      </div>
    </div>
  );
}
