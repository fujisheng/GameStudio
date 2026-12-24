import { useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { useProjectOverviewData } from "../../../lib/v3/use-project-overview-data";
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

export function ProjectOverviewHome({
  project,
  onOpenWorkItem,
  onCreateWorkItem,
}: ProjectOverviewHomeProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const data = useProjectOverviewData(project.id);
  const [askingDirector, setAskingDirector] = useState(false);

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
      <Button
        variant="secondary"
        size="md"
        leadingIcon="kanban"
        onClick={() => openBoardView("kanban")}
        testId="board-overview-open-kanban-btn"
      >
        进入看板
      </Button>
      <Button
        variant="primary"
        size="md"
        leadingIcon="plus"
        onClick={onCreateWorkItem}
        testId="board-overview-create-btn"
      >
        新建工作项
      </Button>
    </>
  );

  return (
    <div
      data-testid="project-overview-home"
      className="gs-v3-board-page mx-auto w-full max-w-[1160px] px-4 py-3 lg:px-5 lg:py-4"
    >
      <BoardHeader
        title={`${project.name} · 概览`}
        subtitle={headerSubtitle}
        actions={headerActions}
        hideOnMobile
      />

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
              variant: "secondary",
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
            onSelectStatus={() => openBoardView("kanban")}
          />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="min-w-0 space-y-4 lg:col-span-2">
              <KeyTasksList
                items={data.keyTasks}
                onOpenWorkItem={onOpenWorkItem}
                onViewAll={() => openBoardView("list")}
              />

              <Card testId="overview-recent-reports" padding="none" className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">近期报告</h2>
                  <button
                    type="button"
                    onClick={() =>
                      studio?.openProjectView?.(project.id, "reports", {
                        navigationMode: "peer",
                      })
                    }
                    className="text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)]"
                  >
                    全部报告
                  </button>
                </div>
                {data.recentReports.length === 0 ? (
                  <div className="px-4 py-5 text-[12px] text-[var(--gs-text-muted)]">
                    暂无任务报告，执行工单完成后将自动汇总到此处。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--gs-border)]">
                    {data.recentReports.map((report) => (
                      <button
                        key={report.taskId}
                        type="button"
                        onClick={() =>
                          studio?.openProjectView?.(project.id, "reports", {
                            navigationMode: "peer",
                          })
                        }
                        className="flex w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium text-[var(--gs-text-strong)]">
                            {report.title}
                          </div>
                          {report.executiveSummary ? (
                            <div className="mt-0.5 truncate text-[11px] text-[var(--gs-text-muted)]">
                              {report.executiveSummary}
                            </div>
                          ) : null}
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
                          {report.updatedAt ? formatTimeShort(report.updatedAt) : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="min-w-0 space-y-4">
              <Card testId="overview-director-digest" padding="md" className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="gs-v3-board-section-title">主管摘要</h2>
                  <button
                    type="button"
                    onClick={() =>
                      v3
                        ? v3.enterProjectComm(project.id, { selection: { kind: "supervisor" } })
                        : studio?.openProjectView?.(project.id, "comm", { navigationMode: "peer" })
                    }
                    className="text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)]"
                  >
                    联系主管
                  </button>
                </div>
                <p className="text-[12px] leading-5 text-[var(--gs-text-secondary)]">
                  {data.digest?.markdownSummary?.trim() ||
                    data.dispatchState?.thread?.latestDigest?.trim() ||
                    `当前有 ${data.statusCounts.in_progress} 项进行中、${data.statusCounts.needs_you} 项待拍板、${data.statusCounts.waiting_blocked} 项受阻或等待外部。`}
                </p>
              </Card>

              <Card testId="overview-member-activity" padding="none" className="overflow-hidden">
                <div className="border-b border-[var(--gs-border)] px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">成员活动</h2>
                </div>
                {data.memberActivity.length === 0 ? (
                  <div className="px-3.5 py-4 text-[12px] text-[var(--gs-text-muted)]">
                    暂无项目成员记录。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--gs-border)]">
                    {data.memberActivity.slice(0, 6).map((m) => (
                      <div
                        key={m.memberId}
                        className="flex items-center justify-between gap-2 px-3.5 py-2"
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
                            <div className="truncate text-[12px] font-medium text-[var(--gs-text-strong)]">
                              {m.displayName}
                            </div>
                            <div className="truncate text-[10.5px] text-[var(--gs-text-muted)]">
                              {m.title || "项目成员"}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-[var(--gs-text-muted)]">
                          <StatusDot
                            tone={m.needsYouCount > 0 ? "warning" : m.isRunning ? "accent" : "neutral"}
                            size={6}
                            pulse={m.isRunning}
                          />
                          <span>{m.activeCount} 项进行</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card testId="overview-activity-timeline" padding="none" className="overflow-hidden">
                <div className="border-b border-[var(--gs-border)] px-3.5 py-2.5">
                  <h2 className="gs-v3-board-section-title">最近动态</h2>
                </div>
                {data.activity.length === 0 ? (
                  <div className="px-3.5 py-4 text-[12px] text-[var(--gs-text-muted)]">
                    暂无最新动态。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--gs-border)]">
                    {data.activity.slice(0, 6).map((entry) => (
                      <div key={entry.id} className="px-3.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
                            {entry.title}
                          </span>
                          <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--gs-text-subtle)]">
                            {formatTimeShort(entry.timestamp)}
                          </span>
                        </div>
                        {entry.summary ? (
                          <div className="mt-0.5 truncate text-[11px] text-[var(--gs-text-muted)]">
                            {entry.summary}
                          </div>
                        ) : null}
                      </div>
                    ))}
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
