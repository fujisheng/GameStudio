import { useEffect, useMemo, useState } from "react";
import {
  type OrgMemberSummary,
  type ProjectOrgMember,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { buildMemberDisplayMap, resolveMemberDisplay } from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../lib/work-item-assignee";
import { StudioIcon } from "../icons";
import { EmptyState } from "../ui/EmptyState";
import { HighlightedText } from "../ui/HighlightedText";
import { ProgressBar } from "../ui/ProgressBar";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import {
  deriveWorkItemLifecycle,
  sortLifecycleColumnWorkItems,
} from "../v3/board/BoardKanbanView";
import { MemberMicroBadge, PriorityMicroText } from "./WorkItemCard";

interface ProjectBoardListViewProps {
  items: WorkItem[];
  projectMembers?: ProjectOrgMember[];
  projectNameById?: ReadonlyMap<string, string>;
  currentMemberId?: string | null;
  searchQuery?: string;
  onOpen: (itemId: string) => void;
  onOpenInDock?: (itemId: string) => void;
  onOpenReport?: (itemId: string) => void;
  onClaim: (item: WorkItem) => void;
  onStatusChange: (item: WorkItem, nextStatus: WorkItemStatus) => void;
  onStageChange?: (
    item: WorkItem,
    nextStatus: WorkItemStatus,
    nextStage: TaskLifecycleStage,
  ) => void;
}

type ListStageGroupKey = "executing" | "reviewing" | "backlog" | "completed";

const STAGE_GROUPS: ReadonlyArray<{
  key: ListStageGroupKey;
  label: string;
  dotClass: string;
}> = [
  {
    key: "executing",
    label: "进行中",
    dotClass: "bg-[var(--status-in-progress,var(--gs-warning))]",
  },
  {
    key: "reviewing",
    label: "待审阅",
    dotClass: "bg-[var(--info,var(--gs-accent))]",
  },
  {
    key: "backlog",
    label: "待办",
    dotClass: "bg-[var(--faint-foreground,var(--gs-text-subtle))]",
  },
  {
    key: "completed",
    label: "已完成",
    dotClass: "",
  },
];

const STATUS_OPTIONS = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "reviewing", label: "待审阅" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const STATUS_TONE: Record<string, StatusDotTone> = {
  planned: "neutral",
  in_progress: "info",
  reviewing: "info",
  waiting: "neutral",
  needs_you: "warning",
  blocked: "danger",
  done: "success",
  canceled: "neutral",
};

function resolveDisplayStatusKey(item: WorkItem): string {
  const derived = deriveWorkItemLifecycle(item);
  if (derived.stage === "reviewing" && item.status === "in_progress") {
    return "reviewing";
  }
  return item.status;
}

function fmtDate(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getCompletedRecency(item: WorkItem): number {
  return item.completedAt ?? item.updatedAt ?? item.createdAt ?? 0;
}

function getSubProgressLabel(item: WorkItem): string | null {
  const childCount = item.childCount ?? 0;
  const linkedTickets = item.linkedTickets ?? [];
  const ticketTotal = linkedTickets.length;
  const ticketDone = linkedTickets.filter(
    (t) => t.status === "done" || t.status === "merged",
  ).length;
  const checklistTotal = item.checklistTotal ?? 0;
  const checklistDone = item.checklistDone ?? 0;

  if (childCount > 0) return `${childCount} 子单`;
  if (ticketTotal > 0) return `${ticketDone}/${ticketTotal} 子单`;
  if (checklistTotal > 0) return `${checklistDone}/${checklistTotal}`;
  return null;
}

export function ProjectBoardListView({
  items,
  projectMembers = [],
  projectNameById,
  currentMemberId,
  searchQuery,
  onOpen,
  onOpenInDock,
  onOpenReport,
  onClaim,
  onStatusChange,
  onStageChange,
}: ProjectBoardListViewProps) {
  const studio = useOptionalStudio();
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [isMobileList, setIsMobileList] = useState(
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );

  useEffect(() => {
    const onResize = () => setIsMobileList(window.innerWidth < 768);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const effectiveCurrentMemberId = currentMemberId ?? studio?.currentMemberId ?? null;
  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...projectMembers,
          ...(studio?.members ?? []),
          ...items.flatMap((it) => [it.owner, it.assignee]),
        ],
        {
          currentMemberId: effectiveCurrentMemberId,
          currentUserId: studio?.user?.id ?? null,
          currentUser: studio?.user ?? null,
        },
      ),
    [effectiveCurrentMemberId, items, projectMembers, studio?.members, studio?.user],
  );

  const groupedSections = useMemo(() => {
    const buckets: Record<ListStageGroupKey, WorkItem[]> = {
      executing: [],
      reviewing: [],
      backlog: [],
      completed: [],
    };
    for (const item of items) {
      const derived = deriveWorkItemLifecycle(item);
      if (derived.stage === "executing") buckets.executing.push(item);
      else if (derived.stage === "reviewing") buckets.reviewing.push(item);
      else if (derived.stage === "completed") buckets.completed.push(item);
      else buckets.backlog.push(item);
    }
    buckets.executing = sortLifecycleColumnWorkItems(buckets.executing);
    buckets.reviewing = sortLifecycleColumnWorkItems(buckets.reviewing);
    buckets.backlog = sortLifecycleColumnWorkItems(buckets.backlog);
    buckets.completed.sort((a, b) => getCompletedRecency(b) - getCompletedRecency(a));

    return STAGE_GROUPS.map((meta) => ({
      ...meta,
      items: buckets[meta.key],
    })).filter((group) => group.items.length > 0);
  }, [items]);

  const toggleGroup = (key: ListStageGroupKey) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (items.length === 0) {
    return (
      <div
        data-testid="board-list-view"
        className="gs-board-list-wrap gs-board-list-fullbleed flex min-h-0 flex-1 items-center justify-center bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <EmptyState
          size="sm"
          icon="table"
          title="当前筛选条件下暂无任务"
          description="新建任务或调整筛选条件以查看任务明细。"
        />
      </div>
    );
  }

  return (
    <div
      className="gs-board-list-wrap gs-board-list-fullbleed flex min-h-0 flex-1 flex-col bg-[var(--page-canvas,var(--gs-surface))]"
      data-testid="board-list-view"
    >
      {/* Mobile (<768px) grouped compact card rows */}
      {isMobileList ? (
        <div
          data-testid="board-list-mobile-cards"
          className="flex-1 overflow-y-auto md:hidden"
        >
          {groupedSections.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.key]);
            return (
              <section key={group.key} data-testid={`board-list-group-${group.key}`}>
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroup(group.key)}
                  className="gs-board-list-group-head flex h-9 w-full items-center gap-2 px-3 text-left text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]"
                >
                  <StudioIcon
                    name={isCollapsed ? "chevron-right" : "chevron-down"}
                    size="xs"
                    className="shrink-0 opacity-70"
                    aria-hidden
                  />
                  {group.key === "completed" ? (
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                      aria-hidden
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${group.dotClass}`}
                    />
                  )}
                  <span className="truncate font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    {group.label}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {group.items.length}
                  </span>
                </button>
                {!isCollapsed ? (
                  <div className="divide-y divide-[var(--border,var(--gs-border))]">
                    {group.items.map((item) => {
                      const overdue = Boolean(item.healthFlags?.includes("overdue"));
                      const statusKey = resolveDisplayStatusKey(item);
                      const statusLabel =
                        STATUS_OPTIONS.find((opt) => opt.value === statusKey)?.label ??
                        item.status;
                      const subLabel = getSubProgressLabel(item);
                      const resolved = item.assigneeMemberId
                        ? resolveMemberDisplay(item.assigneeMemberId, memberMap, {
                            preferredName: item.assignee?.displayName,
                            kind: item.assignee?.kind,
                            currentMemberId: effectiveCurrentMemberId,
                          })
                        : null;
                      return (
                        <button
                          key={`m-${item.id}`}
                          type="button"
                          data-testid={`board-list-mobile-card-${item.id}`}
                          onClick={() => onOpen(item.id)}
                          className="flex w-full flex-col items-stretch gap-1.5 overflow-hidden border-0 bg-transparent px-3 py-2.5 text-left transition-colors active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                <span className="font-mono tabular-nums">
                                  {formatWorkItemKey(item)}
                                </span>
                                {projectNameById?.get(item.projectId) ? (
                                  <>
                                    <span aria-hidden="true" className="opacity-60">·</span>
                                    <span
                                      data-testid="list-work-item-project-badge"
                                      className="max-w-[100px] truncate"
                                    >
                                      {projectNameById.get(item.projectId)}
                                    </span>
                                  </>
                                ) : null}
                                {item.phaseName ? (
                                  <span className="truncate">◇ {item.phaseName}</span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                                <HighlightedText text={item.title} query={searchQuery} />
                              </div>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                              {item.status === "done" ? (
                                <StudioIcon
                                  name="check-circle"
                                  size="xs"
                                  className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                                  aria-hidden
                                />
                              ) : (
                                <StatusDot
                                  tone={STATUS_TONE[statusKey] ?? "neutral"}
                                  size={6}
                                  pulse={statusKey === "in_progress"}
                                />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            <div className="flex min-w-0 items-center gap-2">
                              <PriorityMicroText priority={item.priority} />
                              <span className="truncate">
                                {resolved && !resolved.isUnknown
                                  ? resolved.displayName
                                  : resolveWorkItemAssigneeDisplay(item, memberMap, {
                                      currentMemberId: effectiveCurrentMemberId,
                                    }).displayName}
                              </span>
                              {subLabel ? (
                                <span className="shrink-0 font-mono tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                  · {subLabel}
                                </span>
                              ) : null}
                            </div>
                            <span
                              className={`shrink-0 tabular-nums ${
                                overdue
                                  ? "font-medium text-[var(--destructive,var(--gs-danger))]"
                                  : ""
                              }`}
                            >
                              {fmtDate(item.dueAt)}
                            </span>
                          </div>
                          <div className="gs-board-progress-track">
                            <ProgressBar
                              value={item.progressPct}
                              size="sm"
                              tone={
                                item.status === "blocked"
                                  ? "danger"
                                  : item.status === "done"
                                    ? "success"
                                    : "accent"
                              }
                              label={`${item.title} 进度`}
                              showValue
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : (
        /* Desktop full-bleed Linear-style grouped table */
        <div className="hidden min-h-0 flex-1 overflow-auto md:block">
          <table className="gs-board-list-table w-full table-fixed border-collapse text-left text-[12px] leading-4">
            <thead className="sticky top-0 z-10 bg-[var(--page-canvas,var(--gs-surface))]">
              <tr className="gs-hairline-b text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <th className="gs-bl-col-key w-[78px] whitespace-nowrap py-2 pl-4 pr-2">
                  编号
                </th>
                <th className="gs-bl-col-title min-w-[220px] whitespace-nowrap px-2 py-2">
                  任务标题
                </th>
                <th className="gs-bl-col-priority w-[68px] whitespace-nowrap px-2 py-2">
                  优先级
                </th>
                <th className="gs-bl-col-assignee w-[132px] whitespace-nowrap px-2 py-2">
                  负责人
                </th>
                <th className="gs-bl-col-progress w-[184px] whitespace-nowrap px-2 py-2">
                  子单/进度
                </th>
                <th className="gs-bl-col-due w-[104px] whitespace-nowrap px-2 py-2">
                  截止日
                </th>
                <th className="gs-bl-col-status w-[154px] whitespace-nowrap py-2 pl-2 pr-4 text-left">
                  操作/快速状态
                </th>
              </tr>
            </thead>
            {groupedSections.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.key]);
              return (
                <tbody key={group.key}>
                  <tr
                    data-testid={`board-list-group-${group.key}`}
                    className="gs-board-list-group-row"
                  >
                    <td colSpan={7} className="p-0">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroup(group.key)}
                        className="flex h-[34px] w-full items-center gap-2 border-0 bg-transparent px-4 text-left text-[12px] leading-4 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <StudioIcon
                          name={isCollapsed ? "chevron-right" : "chevron-down"}
                          size="xs"
                          className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
                          aria-hidden
                        />
                        {group.key === "completed" ? (
                          <StudioIcon
                            name="check-circle"
                            size="xs"
                            className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                            aria-hidden
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${group.dotClass}`}
                          />
                        )}
                        <span className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                          {group.label}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          {group.items.length}
                        </span>
                      </button>
                    </td>
                  </tr>
                  {!isCollapsed
                    ? group.items.map((item) => {
                        const overdue = Boolean(item.healthFlags?.includes("overdue"));
                        const isClosed = item.status === "done" || item.status === "canceled";
                        const derived = deriveWorkItemLifecycle(item);
                        const statusKey = resolveDisplayStatusKey(item);
                        const subLabel = getSubProgressLabel(item);
                        const showPhase =
                          Boolean(item.phaseName?.trim()) &&
                          !(item.isMilestone && item.phaseName?.trim() === item.title.trim());

                        return (
                          <tr
                            key={item.id}
                            data-testid={`board-list-row-${item.id}`}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey) {
                                (onOpenInDock ?? onOpen)(item.id);
                                return;
                              }
                              onOpen(item.id);
                            }}
                            className={`gs-v2-board-list-row group cursor-pointer ${
                              isClosed ? "opacity-75" : ""
                            }`}
                          >
                            <td className="gs-bl-col-key h-[40px] py-1.5 pl-4 pr-2 align-middle font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                              <div className="flex flex-col leading-[14px]">
                                <span>{formatWorkItemKey(item)}</span>
                                {projectNameById?.get(item.projectId) ? (
                                  <span
                                    data-testid="list-work-item-project-badge"
                                    title={projectNameById.get(item.projectId)}
                                    className="max-w-[84px] truncate font-sans text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                                  >
                                    {projectNameById.get(item.projectId)}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="gs-bl-col-title h-[40px] min-w-[220px] px-2 py-1.5 align-middle">
                              <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                                {item.isMilestone ? (
                                  <span
                                    title="里程碑"
                                    className="shrink-0 text-[11px] leading-[15px] text-[var(--brand,var(--gs-accent))]"
                                  >
                                    ◆
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (e.metaKey || e.ctrlKey) {
                                      (onOpenInDock ?? onOpen)(item.id);
                                      return;
                                    }
                                    onOpen(item.id);
                                  }}
                                  className={`min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium leading-[18px] hover:text-[var(--brand,var(--gs-accent-text))] ${
                                    isClosed
                                      ? "text-[var(--muted-foreground,var(--gs-text-muted))] line-through"
                                      : "text-[var(--foreground,var(--gs-text-strong))]"
                                  }`}
                                >
                                  <HighlightedText text={item.title} query={searchQuery} />
                                </button>
                                {derived.needsYou ? (
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]">
                                    <StatusDot tone="warning" size={6} />
                                    <span>待拍板</span>
                                  </span>
                                ) : derived.exception === "blocked" ? (
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                                    <StatusDot tone="danger" size={6} />
                                    <span>阻塞</span>
                                  </span>
                                ) : derived.exception === "failed" ? (
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                                    <StatusDot tone="danger" size={6} />
                                    <span>失败</span>
                                  </span>
                                ) : derived.stage === "planning" ? (
                                  <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                    方案中
                                  </span>
                                ) : null}
                                {(item.reportCount ?? 0) > 0 ? (
                                  <button
                                    type="button"
                                    data-testid={`board-list-report-btn-${item.id}`}
                                    aria-label="查看交付报告"
                                    title={`${item.reportCount} 份交付报告`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (onOpenReport) {
                                        onOpenReport(item.id);
                                      } else {
                                        onOpen(item.id);
                                      }
                                    }}
                                    className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded border-0 bg-transparent px-1 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                                  >
                                    <StudioIcon name="clipboard-check" size="xs" aria-hidden />
                                    <span>{item.reportCount}</span>
                                  </button>
                                ) : null}
                                {showPhase ? (
                                  <span className="gs-bl-phase-tag max-w-[136px] shrink-0 truncate whitespace-nowrap text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                    ◇ {item.phaseName}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="gs-bl-col-priority h-[40px] px-2 py-1.5 align-middle">
                              <PriorityMicroText
                                priority={item.priority}
                                className={isClosed ? "opacity-60" : ""}
                              />
                            </td>
                            <td className="gs-bl-col-assignee h-[40px] px-2 py-1.5 align-middle">
                              {item.assignee || item.assigneeMemberId ? (
                                (() => {
                                  const resolved = item.assigneeMemberId
                                    ? resolveMemberDisplay(item.assigneeMemberId, memberMap, {
                                        preferredName: item.assignee?.displayName,
                                        kind: item.assignee?.kind,
                                        currentMemberId: effectiveCurrentMemberId,
                                      })
                                    : null;
                                  const summary: OrgMemberSummary | null =
                                    item.assignee ??
                                    (resolved && !resolved.isUnknown
                                      ? {
                                          id: resolved.id,
                                          kind: resolved.kind as OrgMemberSummary["kind"],
                                          displayName: resolved.displayName,
                                          slug: null,
                                          userId: null,
                                          avatar: {
                                            ...(resolved.avatarId
                                              ? { avatarId: resolved.avatarId }
                                              : {}),
                                            ...(resolved.avatarUrl
                                              ? { avatarUrl: resolved.avatarUrl }
                                              : {}),
                                          },
                                        }
                                      : null);
                                  return (
                                    <MemberMicroBadge
                                      member={summary}
                                      memberId={item.assigneeMemberId}
                                      isCurrentUser={Boolean(
                                        effectiveCurrentMemberId &&
                                          item.assigneeMemberId === effectiveCurrentMemberId,
                                      )}
                                    />
                                  );
                                })()
                              ) : (() => {
                                const effective = resolveWorkItemAssigneeDisplay(item, memberMap, {
                                  currentMemberId: effectiveCurrentMemberId,
                                });
                                if (effective.kind === "delegated_worker") {
                                  return (
                                    <div className="inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                      <StudioIcon name="cpu" size="xs" className="shrink-0 opacity-75" aria-hidden />
                                      <span className="truncate">{effective.displayName}</span>
                                    </div>
                                  );
                                }
                                return (
                                  <div className="inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px]">
                                    <span
                                      aria-hidden="true"
                                      className="inline-block h-4 w-4 shrink-0 rounded-full border border-dashed border-[var(--faint-foreground,var(--gs-border-strong))]"
                                    />
                                    <span className="truncate text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                      未指派
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onClaim(item);
                                      }}
                                      className="shrink-0 rounded border-0 bg-transparent px-1 py-0.5 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] opacity-0 transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] group-hover:opacity-100 focus-visible:opacity-100"
                                    >
                                      认领
                                    </button>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="gs-bl-col-progress gs-board-progress-track h-[40px] px-2 py-1.5 align-middle">
                              <div className="flex min-w-0 items-center gap-2">
                                {subLabel ? (
                                  <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                    {subLabel}
                                  </span>
                                ) : null}
                                <div className="min-w-0 flex-1">
                                  <ProgressBar
                                    value={item.progressPct}
                                    size="sm"
                                    tone={
                                      item.status === "blocked"
                                        ? "danger"
                                        : item.status === "done"
                                          ? "success"
                                          : item.status === "needs_you"
                                            ? "warning"
                                            : "accent"
                                    }
                                    label={`${item.title} 进度`}
                                    showValue
                                  />
                                </div>
                              </div>
                            </td>
                            <td
                              className={`gs-bl-col-due h-[40px] whitespace-nowrap px-2 py-1.5 align-middle text-[12px] leading-4 tabular-nums ${
                                overdue
                                  ? "font-medium text-[var(--destructive,var(--gs-danger))]"
                                  : "text-[var(--muted-foreground,var(--gs-text-secondary))]"
                              }`}
                            >
                              {fmtDate(item.dueAt)}
                            </td>
                            <td
                              className="gs-bl-col-status h-[40px] py-1.5 pl-2 pr-4 align-middle"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex w-full min-w-0 items-center justify-start gap-1.5">
                                {item.status === "done" ? (
                                  <StudioIcon
                                    name="check-circle"
                                    size="xs"
                                    className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                                    aria-hidden
                                  />
                                ) : (
                                  <StatusDot
                                    tone={STATUS_TONE[statusKey] ?? "neutral"}
                                    size={6}
                                    pulse={statusKey === "in_progress"}
                                  />
                                )}
                                <div className="min-w-0 shrink">
                                  <StudioSelect
                                    value={statusKey}
                                    onChange={(v) => {
                                      if (v === "reviewing") {
                                        if (onStageChange) {
                                          onStageChange(item, "in_progress", "reviewing");
                                        } else {
                                          onStatusChange(item, "in_progress");
                                        }
                                        return;
                                      }
                                      onStatusChange(item, v as WorkItemStatus);
                                    }}
                                    options={STATUS_OPTIONS}
                                    ariaLabel={`变更 ${item.title} 状态`}
                                    size="sm"
                                    className="gs-bl-status-select w-auto min-w-[92px] max-w-[116px]"
                                  />
                                </div>
                                {onOpenInDock ? (
                                  <button
                                    type="button"
                                    aria-label="在辅助面板打开"
                                    title="在辅助面板打开"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenInDock(item.id);
                                    }}
                                    className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--faint-foreground,var(--gs-text-subtle))] opacity-0 transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] group-hover:opacity-100 focus-visible:opacity-100"
                                  >
                                    <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    : null}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </div>
  );
}
