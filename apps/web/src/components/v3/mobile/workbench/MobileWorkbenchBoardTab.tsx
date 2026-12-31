import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  clampProgressPct,
  type Project,
  type ProjectOrgMember,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../../lib/api";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { useOptionalStudio } from "../../../../lib/store";
import {
  getWorkItemSessionProgressSummary,
  isSessionsDoneAwaitingBotReview,
} from "../../../../lib/session-lineage-ui";
import { formatWorkItemKey } from "../../../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../../../lib/work-item-assignee";
import { clearProjectOverviewCache } from "../../../../lib/v3/use-project-overview-data";
import {
  invalidateScopedWorkItemsCache,
  useScopedWorkItems,
} from "../../../../lib/v3/use-scoped-work-items";
import { MemberAvatar } from "../../../MemberAvatar";
import { StudioIcon } from "../../../icons";
import { ActionSheet } from "../../../ui/ActionSheet";
import { EmptyState } from "../../../ui/EmptyState";
import { StatusDot } from "../../../ui/StatusDot";
import { TaskStatusRingIcon } from "../../shared/TaskStatusRingIcon";
import {
  deriveWorkItemLifecycle,
  mapWorkItemToLifecycleColumn,
  type KanbanLifecycleColumnKey,
} from "../../board/BoardKanbanView";

const LazyWorkItemDetailCanvas = lazy(() =>
  import("../../board/WorkItemDetailCanvas").then((m) => ({
    default: m.WorkItemDetailCanvas,
  })),
);

const MOBILE_BOARD_LANES: ReadonlyArray<{
  key: KanbanLifecycleColumnKey;
  label: string;
  targetStatus: WorkItemStatus;
  targetStage: TaskLifecycleStage;
}> = [
  { key: "backlog", label: "待开始", targetStatus: "planned", targetStage: "backlog" },
  { key: "executing", label: "进行中", targetStatus: "in_progress", targetStage: "executing" },
  { key: "reviewing", label: "待审阅", targetStatus: "in_progress", targetStage: "reviewing" },
  { key: "completed", label: "已完成", targetStatus: "done", targetStage: "completed" },
];

type MobileBoardViewMode = "kanban" | "timeline";

function formatShortMonthDay(ts: number | null | undefined): string | null {
  if (!ts || !Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

function formatMonthGroupLabel(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "未排期任务";
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

export interface MobileWorkbenchBoardTabProps {
  project: Project;
}

/**
 * Mobile v9.0 单项目移动工作台 — 「看板」页签。
 * 彻底抛弃 390px 下 4 列缩微或纵向堆叠：默认单列展示「进行中」（为空则落至首个非空列），
 * 顶部状态切换胶囊 + 底部「流转状态」ActionSheet，右上轻开关切换竖版「时间轴」里程碑日程。
 */
export function MobileWorkbenchBoardTab({ project }: MobileWorkbenchBoardTabProps) {
  const studio = useOptionalStudio();
  const mobileNavStack = useMobileNavStack();
  const scope = useMemo(() => ({ kind: "project" as const, projectId: project.id }), [project.id]);
  const projectsArr = useMemo(() => [project], [project]);
  const scoped = useScopedWorkItems(scope, projectsArr);

  const [viewMode, setViewMode] = useState<MobileBoardViewMode>("kanban");
  const [userPickedLane, setUserPickedLane] = useState<KanbanLifecycleColumnKey | null>(null);
  const [moveTargetItem, setMoveTargetItem] = useState<WorkItem | null>(null);
  const [movingItemId, setMovingItemId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [optimisticOverrides, setOptimisticOverrides] = useState<
    Record<string, { status: WorkItemStatus; lifecycleStage: TaskLifecycleStage }>
  >({});
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const detailPushedRef = useRef(false);
  const observedDetailTrueRef = useRef(false);

  const rawWorkItems = useMemo(
    () =>
      (scoped.workItemsByProject.get(project.id) ?? []).filter(
        (item) => item.archivedAt == null,
      ),
    [project.id, scoped.workItemsByProject],
  );

  const workItems = useMemo(
    () =>
      rawWorkItems.map((item) => {
        const ov = optimisticOverrides[item.id];
        return ov
          ? { ...item, status: ov.status, lifecycleStage: ov.lifecycleStage }
          : item;
      }),
    [optimisticOverrides, rawWorkItems],
  );

  const jobs = useMemo(
    () => scoped.jobsByProject.get(project.id) ?? [],
    [project.id, scoped.jobsByProject],
  );
  const members = useMemo(
    () => scoped.membersByProject.get(project.id) ?? [],
    [project.id, scoped.membersByProject],
  );

  const linkedJobsByWorkItemId = useMemo(() => {
    const map = new Map<string, WorkerJob[]>();
    for (const job of jobs) {
      if (!job.itemId) continue;
      const list = map.get(job.itemId) ?? [];
      list.push(job);
      map.set(job.itemId, list);
    }
    return map;
  }, [jobs]);

  const memberById = useMemo(() => {
    const map = new Map<string, ProjectOrgMember>();
    for (const m of members) map.set(m.memberId, m);
    return map;
  }, [members]);

  const lanes = useMemo(() => {
    const buckets: Record<KanbanLifecycleColumnKey, WorkItem[]> = {
      backlog: [],
      executing: [],
      reviewing: [],
      completed: [],
    };
    for (const item of workItems) {
      const col = mapWorkItemToLifecycleColumn(item, linkedJobsByWorkItemId.get(item.id));
      buckets[col].push(item);
    }
    return buckets;
  }, [linkedJobsByWorkItemId, workItems]);

  const defaultLane = useMemo<KanbanLifecycleColumnKey>(() => {
    if (lanes.executing.length > 0) return "executing";
    for (const lane of MOBILE_BOARD_LANES) {
      if (lanes[lane.key].length > 0) return lane.key;
    }
    return "executing";
  }, [lanes]);

  const activeLane = userPickedLane ?? defaultLane;

  // Sync pushed task detail with Phase A back stack
  useEffect(() => {
    if (mobileNavStack.projectDetailOpen) {
      observedDetailTrueRef.current = true;
      return;
    }
    if (
      detailPushedRef.current &&
      observedDetailTrueRef.current &&
      selectedItemId != null
    ) {
      detailPushedRef.current = false;
      observedDetailTrueRef.current = false;
      setSelectedItemId(null);
    }
  }, [mobileNavStack.projectDetailOpen, selectedItemId]);

  useEffect(() => {
    return () => {
      if (detailPushedRef.current) {
        detailPushedRef.current = false;
        observedDetailTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  const openTaskDetail = (itemId: string) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setSelectedItemId(itemId);
    mobileNavStackActions.setProjectDetailOpen(true);
  };

  const closeDetail = () => {
    detailPushedRef.current = false;
    observedDetailTrueRef.current = false;
    setSelectedItemId(null);
    mobileNavStackActions.setProjectDetailOpen(false);
  };

  const handleMoveToLane = async (
    item: WorkItem,
    lane: (typeof MOBILE_BOARD_LANES)[number],
  ) => {
    setMovingItemId(item.id);
    setMoveError(null);
    setOptimisticOverrides((prev) => ({
      ...prev,
      [item.id]: { status: lane.targetStatus, lifecycleStage: lane.targetStage },
    }));
    try {
      await api.transitionWorkItem(project.id, item.id, {
        expectedVersion: item.version,
        toStatus: lane.targetStatus,
        lifecycleStage: lane.targetStage,
      });
      invalidateScopedWorkItemsCache(project.id);
      clearProjectOverviewCache(project.id);
      studio?.bumpWorkItemsVersion?.(project.id);
      await scoped.refreshProject(project.id);
      setOptimisticOverrides((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    } catch (err) {
      setOptimisticOverrides((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      setMoveError(err instanceof Error ? err.message : "流转状态失败");
    } finally {
      setMovingItemId(null);
    }
  };

  const timelineGroups = useMemo(() => {
    const groupsMap = new Map<string, WorkItem[]>();
    const sorted = workItems.slice().sort((a, b) => {
      const aTs = a.startAt ?? a.dueAt ?? Number.MAX_SAFE_INTEGER;
      const bTs = b.startAt ?? b.dueAt ?? Number.MAX_SAFE_INTEGER;
      return aTs - bTs;
    });
    for (const item of sorted) {
      const groupName =
        item.phaseName?.trim() || formatMonthGroupLabel(item.dueAt ?? item.startAt);
      const list = groupsMap.get(groupName) ?? [];
      list.push(item);
      groupsMap.set(groupName, list);
    }
    return Array.from(groupsMap.entries()).map(([name, items]) => {
      const done = items.filter((i) => i.status === "done").length;
      const pct = items.length > 0 ? clampProgressPct((done / items.length) * 100) : 0;
      return { name, items, done, total: items.length, pct };
    });
  }, [workItems]);

  if (selectedItemId) {
    return (
      <div
        data-testid="mobile-board-task-detail-view"
        className="gs-mob-wb-detail-host"
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
              正在加载任务详情…
            </div>
          }
        >
          <LazyWorkItemDetailCanvas
            project={project}
            itemId={selectedItemId}
            workItems={workItems}
            jobs={jobs}
            projectMembers={members}
            hideBackToBoard={false}
            backLabel="看板"
            backTestId="mobile-task-detail-back"
            onBackToBoard={closeDetail}
            onRefreshBoard={() => scoped.refreshProject(project.id)}
          />
        </Suspense>
      </div>
    );
  }

  const activeItems = lanes[activeLane];
  const moveCurrentLane = moveTargetItem
    ? mapWorkItemToLifecycleColumn(
        moveTargetItem,
        linkedJobsByWorkItemId.get(moveTargetItem.id),
      )
    : null;

  return (
    <div
      data-testid="mobile-workbench-board-tab"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {/* Top status switcher pills + light 看板/时间轴 toggle */}
      <div
        data-testid="mobile-board-toolbar"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-[16px] py-[8px]"
      >
        <div
          data-testid="mobile-board-lane-switcher"
          className="gs-v3-no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto pr-1"
        >
          {MOBILE_BOARD_LANES.map((lane) => {
            const count = lanes[lane.key].length;
            const active = viewMode === "kanban" && activeLane === lane.key;
            return (
              <button
                key={lane.key}
                type="button"
                data-testid={`mobile-board-lane-${lane.key}`}
                data-active={active ? "true" : "false"}
                aria-pressed={active}
                onClick={() => {
                  setViewMode("kanban");
                  setUserPickedLane(lane.key);
                }}
                className="gs-mob-wb-lane-tab"
              >
                <span>{lane.label}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-75">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="gs-hairline-l flex shrink-0 items-center pl-2">
          <button
            type="button"
            data-testid="mobile-board-view-toggle"
            data-view-mode={viewMode}
            onClick={() =>
              setViewMode((prev) => (prev === "kanban" ? "timeline" : "kanban"))
            }
            className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-full border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[12px] font-medium whitespace-nowrap text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name={viewMode === "kanban" ? "gantt-chart" : "kanban"} size="xs" />
            <span>{viewMode === "kanban" ? "时间轴" : "看板"}</span>
          </button>
        </div>
      </div>

      {moveError ? (
        <div
          role="alert"
          className="mx-3 mt-2 rounded-[10px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]"
        >
          {moveError}
        </div>
      ) : null}

      <div className="flex flex-1 min-h-0 flex-col gap-[14px] overflow-y-auto overflow-x-hidden overscroll-contain px-[16px] py-[16px] pb-[max(20px,env(safe-area-inset-bottom,0px))]">
        {viewMode === "timeline" ? (
          <div data-testid="mobile-board-timeline-view" className="flex flex-col gap-3">
            {timelineGroups.length === 0 ? (
              <EmptyState
                testId="mobile-board-timeline-empty"
                icon="gantt-chart"
                title="暂无里程碑日程"
                description="为工作项设置阶段或排期后将在此竖向展示。"
              />
            ) : (
              timelineGroups.map((group) => (
                <section
                  key={group.name}
                  className="flex flex-col gap-2 gs-mob-elevated-card p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      {group.name}
                    </h3>
                    <span className="shrink-0 font-mono text-[12px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {group.pct}% · {group.done}/{group.total}
                    </span>
                  </div>
                  <div className="gs-mob-proj-progress-track">
                    <div
                      className="gs-mob-proj-progress-fill"
                      data-complete={group.pct >= 100 && group.total > 0 ? "true" : "false"}
                      style={{ width: `${group.pct}%` }}
                    />
                  </div>
                  <div className="divide-y divide-[var(--border,var(--gs-border))]">
                    {group.items.map((item) => {
                      const startStr = formatShortMonthDay(item.startAt);
                      const dueStr = formatShortMonthDay(item.dueAt);
                      const dateText =
                        startStr && dueStr
                          ? `${startStr}–${dueStr}`
                          : dueStr
                            ? `截止 ${dueStr}`
                            : startStr
                              ? `起 ${startStr}`
                              : "未排期";
                      const derived = deriveWorkItemLifecycle(
                        item,
                        linkedJobsByWorkItemId.get(item.id),
                      );
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`mobile-timeline-row-${item.id}`}
                          onClick={() => openTaskDetail(item.id)}
                          className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent py-2.5 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <div className="w-[68px] shrink-0 font-mono text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                            {dateText}
                          </div>
                          <TaskStatusRingIcon
                            status={
                              derived.exception === "blocked" || derived.exception === "failed"
                                ? "blocked"
                                : item.status
                            }
                            lifecycleStage={derived.stage}
                            progress={item.effectiveProgress ?? item.progressPct}
                            size={14}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                              {item.title}
                            </div>
                            <div className="font-mono text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                              {formatWorkItemKey(item)} · {clampProgressPct(item.progressPct ?? 0)}%
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        ) : (
          <div
            data-testid="mobile-board-active-lane"
            data-lane={activeLane}
            className="flex flex-col gap-[14px]"
          >
            {activeItems.length === 0 ? (
              <EmptyState
                testId="mobile-board-lane-empty"
                icon="kanban"
                title={`「${MOBILE_BOARD_LANES.find((l) => l.key === activeLane)?.label ?? ""}」暂无卡片`}
                description="切换上方状态胶囊查看其他列，或从任务中流转至此。"
              />
            ) : (
              [...activeItems].sort((a, b) => (a.number ?? 0) - (b.number ?? 0)).map((item) => {
                const derived = deriveWorkItemLifecycle(
                  item,
                  linkedJobsByWorkItemId.get(item.id),
                );
                const resolvedAssignee = resolveWorkItemAssigneeDisplay(item, memberById, {
                  fallbackJobs: linkedJobsByWorkItemId.get(item.id),
                });
                const assignee = item.assigneeMemberId
                  ? (memberById.get(item.assigneeMemberId) ?? null)
                  : null;
                const isBlocked =
                  item.status === "blocked" ||
                  derived.exception === "blocked" ||
                  derived.exception === "failed";
                const sessionProgress = getWorkItemSessionProgressSummary(
                  item,
                  linkedJobsByWorkItemId.get(item.id),
                );
                const awaitingBotReview = isSessionsDoneAwaitingBotReview(
                  item,
                  derived.stage,
                  linkedJobsByWorkItemId.get(item.id),
                );
                const isRunning =
                  derived.stage === "executing" &&
                  derived.exception === "none" &&
                  !awaitingBotReview;
                const priLabel = (item.priority || "p2").toUpperCase();
                const priColorClass =
                  priLabel === "P0"
                    ? "font-semibold text-[var(--destructive,var(--gs-danger))]"
                    : priLabel === "P1"
                      ? "font-semibold text-[var(--priority-high,var(--gs-warning))]"
                      : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))]";
                const hasSignalRow =
                  isBlocked ||
                  derived.needsYou ||
                  awaitingBotReview ||
                  sessionProgress.running > 0;

                return (
                  <article
                    key={item.id}
                    data-testid={`mobile-board-card-${item.id}`}
                    className="gs-mob-wb-card"
                  >
                    <button
                      type="button"
                      data-testid={`mobile-board-card-open-${item.id}`}
                      onClick={() => openTaskDetail(item.id)}
                      className="flex w-full flex-col items-stretch gap-2.5 overflow-hidden border-0 bg-transparent p-0 text-left"
                    >
                      <div className="flex min-h-[22px] items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`shrink-0 font-mono text-[11px] leading-[15px] ${priColorClass}`}>
                            {priLabel}
                          </span>
                          <span className="shrink-0 font-mono">{formatWorkItemKey(item)}</span>
                        </div>
                        <div className="flex shrink-0 items-center">
                          {resolvedAssignee.kind === "member" && assignee ? (
                            <span
                              aria-label={assignee.displayName}
                              title={assignee.displayName}
                              className="inline-flex shrink-0"
                            >
                              <MemberAvatar
                                size="xs"
                                kind={assignee.kind}
                                avatar={assignee.avatar}
                                displayName={assignee.displayName}
                                className="h-[22px] w-[22px] rounded-full"
                              />
                            </span>
                          ) : resolvedAssignee.kind === "delegated_worker" ? (
                            <span
                              aria-label={resolvedAssignee.displayName}
                              title={resolvedAssignee.displayName}
                              className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
                            >
                              <StudioIcon name="cpu" size="xs" aria-hidden />
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <h3 className="m-0 line-clamp-2 text-[15px] font-medium leading-[1.45] text-[var(--foreground,var(--gs-text-strong))]">
                        {item.title}
                      </h3>

                      {hasSignalRow ? (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] leading-[15px]">
                          {isBlocked ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[var(--destructive,var(--gs-danger))]">
                              <StatusDot tone="danger" size={6} />
                              <span>阻塞</span>
                            </span>
                          ) : derived.needsYou ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[var(--warning,var(--gs-warning))]">
                              <StatusDot tone="warning" size={6} />
                              <span>待拍板</span>
                            </span>
                          ) : awaitingBotReview ? (
                            <div
                              data-testid={`mobile-board-session-progress-${item.id}`}
                              className="inline-flex items-center gap-1 text-[var(--muted-foreground,var(--gs-text-secondary))]"
                            >
                              <StudioIcon name="terminal" size="xs" className="shrink-0 opacity-75" aria-hidden />
                              <span className="truncate">
                                {sessionProgress.completed}/{sessionProgress.total} 子会话已完成 · 待负责机器人复核
                              </span>
                            </div>
                          ) : sessionProgress.running > 0 ? (
                            <div
                              data-testid={`mobile-board-session-progress-${item.id}`}
                              className="inline-flex items-center gap-1 text-[var(--muted-foreground,var(--gs-text-muted))]"
                            >
                              <StatusDot tone="accent" size={6} pulse={isRunning} />
                              <span className="truncate">
                                {sessionProgress.running}/{sessionProgress.total} 会话运行中
                              </span>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </button>

                    <div className="flex items-center justify-end border-t border-[var(--border,var(--gs-border))] pt-2.5">
                      <button
                        type="button"
                        data-testid={`mobile-board-move-btn-${item.id}`}
                        disabled={movingItemId === item.id}
                        onClick={() => setMoveTargetItem(item)}
                        className="gs-mob-wb-move-btn"
                      >
                        <StudioIcon name="arrow-up-down" size="xs" />
                        <span>流转状态</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}
      </div>

      <ActionSheet
        open={moveTargetItem != null}
        onClose={() => setMoveTargetItem(null)}
        title={moveTargetItem ? `流转「${moveTargetItem.title}」` : "流转状态"}
        testId="mobile-board-move-sheet"
        items={MOBILE_BOARD_LANES.map((lane) => {
          const isCurrent = moveCurrentLane === lane.key;
          return {
            id: lane.key,
            label: isCurrent ? `${lane.label}（当前）` : `移至${lane.label}`,
            testId: `mobile-board-move-option-${lane.key}`,
            disabled: isCurrent,
            onSelect: () => {
              if (!moveTargetItem || isCurrent) return;
              void handleMoveToLane(moveTargetItem, lane);
            },
          };
        })}
      />
    </div>
  );
}
