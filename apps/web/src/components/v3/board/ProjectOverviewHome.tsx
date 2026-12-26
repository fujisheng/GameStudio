import { useMemo, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  setBoardQuickFilterExact,
  useBoardFilterState,
  useProjectOverviewData,
  type BoardSidebarQuickFilter,
} from "../../../lib/v3/use-project-overview-data";
import type { ActivityEntry } from "../../../lib/v3/project-activity";
import { StudioIcon } from "../../icons";
import { MemberAvatar } from "../../MemberAvatar";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton, SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { BoardHeader } from "./BoardHeader";
import { KeyTasksList } from "./KeyTasksList";
import { MilestoneSummaryCard } from "./MilestoneSummaryCard";

export interface ProjectOverviewHomeProps {
  project: Project;
  onOpenWorkItem: (itemId: string) => void;
  onCreateWorkItem: () => void;
  embeddedInBoardShell?: boolean;
  quickFilter?: BoardSidebarQuickFilter;
}

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "自定义",
};

function formatTimeShort(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

function scrubDigestInternalIds(raw: string): string {
  return raw
    .replace(/\bitem:(\d+)\b/g, "WI-$1")
    .replace(/\s+/g, " ")
    .trim();
}

function formatOverviewDirectorDigest(data: {
  digest?: {
    completed: ReadonlyArray<{ number: number; title: string }>;
    inProgressCount: number;
    needsYou: ReadonlyArray<{ number: number; title: string }>;
    risksAndBlocked: ReadonlyArray<{ number: number; title: string }>;
    markdownSummary?: string;
  } | null;
  dispatchState?: { thread?: { latestDigest?: string | null } | null } | null;
  statusCounts: { in_progress: number; needs_you: number; waiting_blocked: number };
}): string {
  if (data.digest) {
    const parts = [
      `已完成 ${data.digest.completed.length} 项`,
      `进行中 ${data.digest.inProgressCount} 项`,
      `待拍板 ${data.digest.needsYou.length} 项`,
    ];
    if (data.digest.risksAndBlocked.length > 0) {
      parts.push(`风险或阻塞 ${data.digest.risksAndBlocked.length} 项`);
    }
    const leadRisk = data.digest.risksAndBlocked[0];
    const leadDone = data.digest.completed[0];
    const tail = leadRisk
      ? `；优先关注 WI-${leadRisk.number} ${leadRisk.title}。`
      : leadDone
        ? `；最新完成 WI-${leadDone.number} ${leadDone.title}。`
        : "。";
    return `${parts.join("、")}${tail}`;
  }
  const latest = data.dispatchState?.thread?.latestDigest?.trim();
  if (latest) {
    return scrubDigestInternalIds(latest);
  }
  return `当前有 ${data.statusCounts.in_progress} 项进行中、${data.statusCounts.needs_you} 项待拍板、${data.statusCounts.waiting_blocked} 项受阻或等待外部。`;
}

export function ProjectOverviewHome({
  project,
  onOpenWorkItem,
  onCreateWorkItem,
  embeddedInBoardShell = false,
  quickFilter = "none",
}: ProjectOverviewHomeProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const filterState = useBoardFilterState(project.id);
  const data = useProjectOverviewData(project.id);
  const [askingDirector, setAskingDirector] = useState(false);

  const effectiveQuickFilter =
    quickFilter !== "none" ? quickFilter : filterState.quickFilter;

  const displayedKeyTasks = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    const hasFilter =
      effectiveQuickFilter !== "none" ||
      Boolean(q) ||
      filterState.priorityFilter !== "all" ||
      filterState.memberFilter !== "all" ||
      filterState.phaseFilter !== "all" ||
      filterState.milestoneOnly;
    if (!hasFilter) return data.keyTasks;
    const nowMs = Date.now();
    const weekMs = 7 * 86_400_000;
    const curMemberId = studio?.currentMemberId ?? null;
    return data.workItems.filter((item) => {
      if (item.archivedAt != null) return false;
      if (q) {
        const hay = `#${item.number} WI-${item.number} ${item.title} ${item.descriptionMd} ${item.phaseName} ${item.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (effectiveQuickFilter === "needs_you" && item.status !== "needs_you") return false;
      if (effectiveQuickFilter === "running" && item.status !== "in_progress") return false;
      if (
        effectiveQuickFilter === "due_soon" &&
        (item.status === "done" ||
          item.status === "canceled" ||
          item.dueAt == null ||
          item.dueAt > nowMs + weekMs)
      ) {
        return false;
      }
      if (
        effectiveQuickFilter === "unassigned" &&
        (item.status === "done" || item.status === "canceled" || item.assigneeMemberId != null)
      ) {
        return false;
      }
      if (filterState.priorityFilter !== "all" && item.priority !== filterState.priorityFilter) {
        return false;
      }
      if (
        filterState.phaseFilter !== "all" &&
        (item.phaseName?.trim() || "未分阶段") !== filterState.phaseFilter
      ) {
        return false;
      }
      if (filterState.milestoneOnly && !item.isMilestone) return false;
      if (filterState.memberFilter === "mine" && curMemberId) {
        if (item.assigneeMemberId !== curMemberId && item.ownerMemberId !== curMemberId) {
          return false;
        }
      } else if (filterState.memberFilter === "unclaimed") {
        if (item.assigneeMemberId !== null) return false;
      } else if (filterState.memberFilter !== "all") {
        if (
          item.assigneeMemberId !== filterState.memberFilter &&
          item.ownerMemberId !== filterState.memberFilter
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    data.keyTasks,
    data.workItems,
    effectiveQuickFilter,
    filterState.memberFilter,
    filterState.milestoneOnly,
    filterState.phaseFilter,
    filterState.priorityFilter,
    filterState.searchQuery,
    studio?.currentMemberId,
  ]);

  const handleOpenReport = (taskId: string) => {
    if (rightDockActions) {
      rightDockActions.openRightDockPane({
        kind: "task_report",
        payload: { projectId: project.id, taskId },
      });
      return;
    }
    studio?.openExecutionDrawer?.("report", taskId, null);
  };

  const handleOpenMemberProfile = (memberId: string) => {
    rightDockActions?.openRightDockPane({
      kind: "member_profile",
      payload: { projectId: project.id, memberId },
    });
  };

  const handleOpenActivity = (entry: ActivityEntry) => {
    if (!entry.targetId) return;
    if (entry.kind === "work_item") {
      onOpenWorkItem(entry.targetId);
    } else if (entry.kind === "report") {
      handleOpenReport(entry.targetId);
    } else if (entry.kind === "turn") {
      rightDockActions?.openRightDockPane({
        kind: "bot_turn_replay",
        payload: { projectId: project.id, turnId: entry.targetId },
      });
    }
  };

  const handleAskDirector = async () => {
    if (askingDirector) return;
    setAskingDirector(true);
    try {
      if (typeof api.sendDispatchMessage === "function") {
        await api.sendDispatchMessage(
          project.id,
          "请帮我拆解当前项目的 M1 里程碑，输出关键任务、优先级、依赖关系与预估工时。",
        );
      }
      studio?.bumpProjectDispatchVersion?.(project.id);
      if (v3) {
        v3.enterProjectComm(project.id, { selection: { kind: "supervisor" } });
      } else {
        studio?.openProjectView?.(project.id, "comm", { navigationMode: "peer" });
      }
    } finally {
      setAskingDirector(false);
    }
  };

  const openBoardView = (view: "kanban" | "list" | "gantt" | "dependency") => {
    v3?.setBoardView(view);
  };

  const headerSubtitle = `${ENGINE_LABELS[project.engineType] ?? project.engineType} · ${
    project.status === "paused" ? "已暂停" : "进行中"
  }${data.todaySpendUsd != null ? ` · 今日成本 $${data.todaySpendUsd.toFixed(2)}` : ""}`;

  const headerActions = (
    <>
      <Button
        variant="ghost"
        size="md"
        leadingIcon="refresh"
        onClick={() => void data.refresh()}
        testId="board-overview-refresh-btn"
      >
        刷新
      </Button>
      <button
        type="button"
        data-testid="board-overview-open-kanban-btn"
        onClick={() => openBoardView("kanban")}
        className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
      >
        <StudioIcon name="kanban" size="xs" strokeWidth={1.6} aria-hidden />
        <span>进入看板</span>
      </button>
    </>
  );

  return (
    <div
      data-testid="project-overview-home"
      className="gs-v3-board-page mx-auto w-full max-w-[1160px] px-4 pt-3 pb-6 lg:px-5 lg:pt-4 lg:pb-7"
    >
      {embeddedInBoardShell ? null : (
        <BoardHeader
          title={`${project.name} · 概览`}
          subtitle={headerSubtitle}
          actions={headerActions}
          hideOnMobile
        />
      )}

      {data.loading && data.workItems.length === 0 ? (
        <SkeletonGroup
          testId="board-loading-skeleton"
          label="正在加载项目概览"
          className="space-y-4"
        >
          <Card padding="md" className="space-y-3">
            <Skeleton width="35%" height={18} />
            <Skeleton width="100%" height={8} />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} variant="rect" height={54} />
              ))}
            </div>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card padding="md" className="space-y-3 lg:col-span-2">
              <Skeleton width="28%" height={14} />
              <SkeletonText lines={5} gap={14} />
            </Card>
            <Card padding="md" className="space-y-3">
              <Skeleton width="40%" height={14} />
              <SkeletonText lines={5} gap={12} />
            </Card>
          </div>
        </SkeletonGroup>
      ) : data.error && data.workItems.length === 0 ? (
        <Card padding="lg">
          <ErrorState
            testId="board-error-state"
            title="加载项目看板失败"
            message={data.error}
            onRetry={() => void data.refresh()}
          />
        </Card>
      ) : data.workItems.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            testId="board-empty-state"
            icon="kanban"
            title="还没有任何工作项"
            description="先创建一个里程碑任务，或者让主管根据项目目标自动拆解 M1 工作项清单。"
            primaryAction={{
              label: "新建工作项",
              icon: "plus",
              onClick: onCreateWorkItem,
              testId: "board-empty-create-btn",
            }}
            secondaryAction={{
              label: askingDirector ? "正在通知主管…" : "让主管拆解 M1",
              icon: "sparkles",
              variant: "ghost",
              disabled: askingDirector,
              onClick: () => void handleAskDirector(),
              testId: "board-empty-ask-director-btn",
            }}
          />
        </Card>
      ) : (
        <>
          <MilestoneSummaryCard
            milestone={data.milestone}
            statusCounts={data.statusCounts}
            onSelectStatus={(bucket) => {
              if (bucket === "needs_you") {
                setBoardQuickFilterExact(project.id, "needs_you");
              } else if (bucket === "in_progress") {
                setBoardQuickFilterExact(project.id, "running");
              } else {
                setBoardQuickFilterExact(project.id, "none");
              }
              openBoardView("kanban");
            }}
          />

          <div className="gs-overview-body-grid">
            <div className="gs-overview-body-main">
              <Card testId="overview-director-digest" padding="md" className="gs-v2-board-card-shell gs-squircle gs-overview-digest-card space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="gs-v3-board-section-title">主管摘要</h2>
                  <button
                    type="button"
                    onClick={() =>
                      v3
                        ? v3.enterProjectComm(project.id, { selection: { kind: "supervisor" } })
                        : studio?.openProjectView?.(project.id, "comm", { navigationMode: "peer" })
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <span>联系主管</span>
                    <StudioIcon name="arrow-right" size="xs" aria-hidden />
                  </button>
                </div>
                <p className="gs-v2-board-card-title text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  {formatOverviewDirectorDigest(data)}
                </p>
              </Card>

              <KeyTasksList
                items={displayedKeyTasks}
                onOpenWorkItem={onOpenWorkItem}
                onViewAll={() => openBoardView("list")}
              />

              <Card testId="overview-recent-reports" padding="none" className="gs-v2-board-card-shell gs-squircle overflow-hidden">
                <div className="gs-hairline-b flex items-center justify-between px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">近期报告</h2>
                  <button
                    type="button"
                    onClick={() =>
                      studio?.openProjectView?.(project.id, "reports", {
                        navigationMode: "peer",
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <span>全部报告</span>
                    <StudioIcon name="arrow-right" size="xs" aria-hidden />
                  </button>
                </div>
                {data.recentReports.length === 0 ? (
                  <div className="px-4 py-5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                    暂无任务报告，执行工单完成后将自动汇总到此处。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border,var(--gs-border))]">
                    {data.recentReports.map((report) => (
                      <button
                        key={report.taskId}
                        type="button"
                        onClick={() => handleOpenReport(report.taskId)}
                        className="flex w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                            {report.title}
                          </div>
                          {report.executiveSummary ? (
                            <div className="mt-0.5 truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {report.executiveSummary}
                            </div>
                          ) : null}
                        </div>
                        <span className="shrink-0 text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          {report.updatedAt ? formatTimeShort(report.updatedAt) : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="gs-overview-body-side">
              <Card testId="overview-member-activity" padding="none" className="gs-v2-board-card-shell gs-squircle overflow-hidden">
                <div className="gs-hairline-b px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">成员活动</h2>
                </div>
                {data.memberActivity.length === 0 ? (
                  <div className="px-3.5 py-4 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                    暂无项目成员记录。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border,var(--gs-border))]">
                    {data.memberActivity.slice(0, 6).map((m) => (
                      <button
                        key={m.memberId}
                        type="button"
                        onClick={() => handleOpenMemberProfile(m.memberId)}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <MemberAvatar
                            kind={m.kind === "human" ? "human" : "bot"}
                            avatarId={m.avatarId}
                            avatarUrl={m.avatarUrl}
                            displayName={m.displayName}
                            size="xs"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))]">
                              {m.displayName}
                            </div>
                            <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {m.title || "项目成员"}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                          <StatusDot
                            tone={m.needsYouCount > 0 ? "warning" : m.isRunning ? "accent" : "neutral"}
                            size={6}
                            pulse={m.isRunning}
                          />
                          <span>{m.activeCount} 项进行</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <Card testId="overview-activity-timeline" padding="none" className="gs-v2-board-card-shell gs-squircle overflow-hidden">
                <div className="gs-hairline-b px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">最近动态</h2>
                </div>
                {data.activity.length === 0 ? (
                  <div className="px-3.5 py-4 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                    暂无最新动态。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border,var(--gs-border))]">
                    {data.activity.slice(0, 6).map((entry) =>
                      entry.targetId && entry.kind !== "digest" ? (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleOpenActivity(entry)}
                          className="block w-full px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text))]">
                              {entry.title}
                            </span>
                            <span className="shrink-0 text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                              {formatTimeShort(entry.timestamp)}
                            </span>
                          </div>
                          {entry.summary ? (
                            <div className="mt-0.5 truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {entry.summary}
                            </div>
                          ) : null}
                        </button>
                      ) : (
                        <div key={entry.id} className="px-3.5 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text))]">
                              {entry.title}
                            </span>
                            <span className="shrink-0 text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                              {formatTimeShort(entry.timestamp)}
                            </span>
                          </div>
                          {entry.summary ? (
                            <div className="mt-0.5 truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {entry.summary}
                            </div>
                          ) : null}
                        </div>
                      ),
                    )}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
