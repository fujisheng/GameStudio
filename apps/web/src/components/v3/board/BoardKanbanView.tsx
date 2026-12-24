import { useMemo, useState } from "react";
import type { Task, WorkItem, WorkItemStatus } from "@gamestudio/protocol";
import type { WorkerJob } from "../../../lib/api";
import { StudioIcon } from "../../icons";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { WorkItemCard } from "../../board/WorkItemCard";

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
  if (status === "queued" || status === "pending") return "planned";
  if (status === "starting" || status === "running") return "in_progress";
  if (status === "needs_input") return "needs_you";
  if (status === "failed" || status === "blocked" || status === "interrupted" || status === "aborted") {
    return "waiting_blocked";
  }
  return "done";
}

export function mapDagTaskToFiveColumn(status: string): KanbanFiveColumnKey {
  if (status === "todo" || status === "planned" || status === "ready") return "planned";
  if (status === "in_progress" || status === "running") return "in_progress";
  if (status === "needs_review" || status === "waiting_approval") return "needs_you";
  if (status === "blocked" || status === "failed") return "waiting_blocked";
  return "done";
}

export interface BoardKanbanViewProps {
  workItems: ReadonlyArray<WorkItem>;
  jobs: ReadonlyArray<WorkerJob>;
  dagTasks: ReadonlyArray<Task>;
  linkedJobsByWorkItemId?: Map<string, WorkerJob[]>;
  currentMemberId?: string | null;
  searchQuery?: string;
  expandLinkedTickets?: boolean;
  onOpenWorkItem: (itemId: string) => void;
  onOpenJob: (jobId: string) => void;
  onOpenDagTask: (taskId: string) => void;
  onClaimWorkItem?: (item: WorkItem) => void;
  onCompleteWorkItem?: (item: WorkItem) => void;
  onArchiveWorkItem?: (item: WorkItem) => void;
  onMoveWorkItemStatus?: (item: WorkItem, nextStatus: WorkItemStatus) => void;
  onRequestCreateInColumn?: (col: KanbanFiveColumnKey) => void;
  isJobCompletionUnread?: (job: WorkerJob) => boolean;
}

const DONE_VIRTUAL_THRESHOLD = 18;
const DONE_COLLAPSE_COUNT = 6;

export function BoardKanbanView({
  workItems,
  jobs,
  dagTasks,
  linkedJobsByWorkItemId,
  currentMemberId,
  searchQuery,
  expandLinkedTickets = false,
  onOpenWorkItem,
  onOpenJob,
  onOpenDagTask,
  onClaimWorkItem,
  onCompleteWorkItem,
  onArchiveWorkItem,
  onMoveWorkItemStatus,
  onRequestCreateInColumn,
  isJobCompletionUnread,
}: BoardKanbanViewProps) {
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<KanbanFiveColumnKey | null>(null);
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [mobileLane, setMobileLane] = useState<"all" | KanbanFiveColumnKey>("all");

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
      KanbanFiveColumnKey,
      { workItems: WorkItem[]; jobs: WorkerJob[]; dagTasks: Task[] }
    > = {
      planned: { workItems: [], jobs: [], dagTasks: [] },
      in_progress: { workItems: [], jobs: [], dagTasks: [] },
      needs_you: { workItems: [], jobs: [], dagTasks: [] },
      waiting_blocked: { workItems: [], jobs: [], dagTasks: [] },
      done: { workItems: [], jobs: [], dagTasks: [] },
    };

    for (const wi of workItems) {
      buckets[mapWorkItemToFiveColumn(wi.status)].workItems.push(wi);
    }
    for (const job of jobs) {
      if (!expandLinkedTickets && linkedIds.has(job.id)) continue;
      buckets[mapJobToFiveColumn(job.status)].jobs.push(job);
    }
    for (const task of dagTasks) {
      buckets[mapDagTaskToFiveColumn(task.status)].dagTasks.push(task);
    }
    return buckets;
  }, [dagTasks, expandLinkedTickets, jobs, linkedIds, workItems]);

  const handleDrop = (col: KanbanFiveColumnDef) => {
    setDragOverCol(null);
    if (!draggingItemId || !onMoveWorkItemStatus) return;
    const item = workItems.find((w) => w.id === draggingItemId);
    setDraggingItemId(null);
    if (!item) return;
    if (mapWorkItemToFiveColumn(item.status) === col.key) return;
    onMoveWorkItemStatus(item, col.targetWorkItemStatus);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {/* Mobile lane selector */}
      <div
        data-testid="kanban-mobile-lane-filter"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 md:hidden"
      >
        <button
          type="button"
          onClick={() => setMobileLane("all")}
          className={`h-7 shrink-0 rounded-md border px-2.5 text-[11.5px] ${
            mobileLane === "all"
              ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
              : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)]"
          }`}
        >
          全部列
        </button>
        {KANBAN_FIVE_COLUMNS.map((col) => {
          const total =
            columns[col.key].workItems.length +
            columns[col.key].jobs.length +
            columns[col.key].dagTasks.length;
          return (
            <button
              key={col.key}
              type="button"
              onClick={() => setMobileLane(col.key)}
              className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] ${
                mobileLane === col.key
                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
                  : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)]"
              }`}
            >
              <span>{col.title}</span>
              <span className="tabular-nums text-[10.5px] opacity-75">{total}</span>
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
        {KANBAN_FIVE_COLUMNS.map((col) => {
          if (mobileLane !== "all" && mobileLane !== col.key) return null;
          const bucket = columns[col.key];
          const totalCount =
            bucket.workItems.length + bucket.jobs.length + bucket.dagTasks.length;
          const isDone = col.key === "done";
          const shouldFoldDone = isDone && !doneExpanded && totalCount > DONE_COLLAPSE_COUNT;
          const visibleWorkItems = shouldFoldDone
            ? bucket.workItems.slice(0, DONE_COLLAPSE_COUNT)
            : bucket.workItems;
          const remainingAfterWi = Math.max(0, DONE_COLLAPSE_COUNT - visibleWorkItems.length);
          const visibleJobs = shouldFoldDone
            ? bucket.jobs.slice(0, remainingAfterWi)
            : bucket.jobs;
          const remainingAfterJobs = Math.max(0, remainingAfterWi - visibleJobs.length);
          const visibleDagTasks = shouldFoldDone
            ? bucket.dagTasks.slice(0, remainingAfterJobs)
            : bucket.dagTasks;
          const hiddenCount = Math.max(
            0,
            totalCount - visibleWorkItems.length - visibleJobs.length - visibleDagTasks.length,
          );
          const useVirtualContainer = isDone && doneExpanded && totalCount > DONE_VIRTUAL_THRESHOLD;

          return (
            <section
              key={col.key}
              data-testid={`kanban-column-${col.key}`}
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
              className={`gs-v3-board-column min-h-[260px] ${
                dragOverCol === col.key ? "border-[var(--gs-accent)]" : ""
              }`}
            >
              <div className="gs-v3-board-column-header">
                <div className="flex min-w-0 items-center gap-2">
                  {/* status-signal-system: done column header MUST NOT render .gs-dot-success */}
                  {isDone ? (
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--gs-text-muted)]"
                    />
                  ) : (
                    <StatusDot tone={col.tone} size={6} />
                  )}
                  <h3 className="truncate text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                    {col.title}
                  </h3>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
                    {totalCount}
                  </span>
                </div>
                {onRequestCreateInColumn && !isDone ? (
                  <button
                    type="button"
                    aria-label={`在${col.title}新建工作项`}
                    onClick={() => onRequestCreateInColumn(col.key)}
                    className="rounded p-0.5 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
                  >
                    <StudioIcon name="plus" size="xs" />
                  </button>
                ) : null}
              </div>

              <div
                data-testid={useVirtualContainer ? "kanban-done-virtual-viewport" : undefined}
                className={`flex min-h-0 flex-1 flex-col gap-2 p-2 ${
                  useVirtualContainer ? "max-h-[560px] overflow-y-auto" : ""
                }`}
              >
                {totalCount === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11.5px] text-[var(--gs-text-subtle)]">
                    暂无卡片
                  </div>
                ) : null}

                {visibleWorkItems.map((wi) => (
                  <WorkItemCard
                    key={wi.id}
                    item={wi}
                    linkedJobs={linkedJobsByWorkItemId?.get(wi.id) ?? []}
                    currentMemberId={currentMemberId}
                    searchQuery={searchQuery}
                    onOpen={onOpenWorkItem}
                    onClaim={onClaimWorkItem}
                    onComplete={onCompleteWorkItem}
                    onArchive={onArchiveWorkItem}
                    onOpenJob={(job) => onOpenJob(job.id)}
                    draggable={Boolean(onMoveWorkItemStatus)}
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
                      className="flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-1.5 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-2.5 text-left transition-colors hover:border-[var(--gs-border-strong)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--gs-text-muted)]">
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <StudioIcon name="terminal" size="xs" className="shrink-0" />
                          <span className="truncate">{job.roleLabel || "执行工单"}</span>
                        </span>
                        {running ? (
                          <span className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-success)]" />
                        ) : doneUnread ? (
                          <span className="gs-dot-success h-1.5 w-1.5 shrink-0 rounded-full" />
                        ) : null}
                      </div>
                      <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-[var(--gs-text-strong)]">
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
                    className="flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-1 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-2.5 text-left transition-colors hover:border-[var(--gs-border-strong)]"
                  >
                    <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--gs-text-muted)]">
                      <StudioIcon name="git-branch" size="xs" />
                      <span className="truncate">DAG 任务</span>
                    </div>
                    <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-[var(--gs-text-strong)]">
                      {task.title}
                    </div>
                  </button>
                ))}

                {shouldFoldDone && hiddenCount > 0 ? (
                  <div
                    data-testid="kanban-done-folded-summary"
                    className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--gs-border)] px-2.5 py-2 text-[11px] text-[var(--gs-text-muted)]"
                  >
                    <span>另有 {hiddenCount} 项已完成</span>
                    <button
                      type="button"
                      data-testid="kanban-done-expand-button"
                      onClick={() => setDoneExpanded(true)}
                      className="font-medium text-[var(--gs-accent-text,var(--gs-accent))] hover:underline"
                    >
                      展开全部
                    </button>
                  </div>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
