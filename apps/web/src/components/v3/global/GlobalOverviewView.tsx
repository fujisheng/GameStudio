import { Suspense, lazy, useEffect, useMemo, useRef } from "react";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { GlobalOverviewFilter } from "../../../lib/v3/workspace-state";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { useIsCompactViewport } from "../../ui/Sheet";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { ProjectPulseCard } from "./ProjectPulseCard";

const LazyNeedsYouQueuePane = lazy(() =>
  import("./NeedsYouQueuePane").then((m) => ({
    default: m.NeedsYouQueuePane,
  })),
);

const FILTER_OPTIONS: ReadonlyArray<{
  value: GlobalOverviewFilter;
  label: string;
  testId: string;
}> = [
  { value: "all", label: "全部", testId: "global-filter-tab-all" },
  { value: "attention", label: "需关注", testId: "global-filter-tab-attention" },
  { value: "running", label: "运行中", testId: "global-filter-tab-running" },
  { value: "needs_you", label: "待我拍板", testId: "global-filter-tab-needs_you" },
];

/**
 * UI v3 全局总览视图（默认筛选 = all，中性克制的项目脉冲视图）。
 */
export function GlobalOverviewView() {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const isCompact = useIsCompactViewport();
  const autoOpenedDockRef = useRef(false);

  const filter: GlobalOverviewFilter = v3?.globalFilter ?? "all";
  const overview = v3?.overview ?? null;
  const loading = v3?.overviewLoading ?? false;
  const error = v3?.overviewError ?? null;
  const totals = overview?.totals;
  const visibleCards = overview?.projects ?? [];

  const totalProjects = totals?.totalProjects ?? studio?.projects.length ?? 0;
  const isWorkspaceEmpty = totalProjects === 0 && !loading && !error;

  const collapsedNormalCount = useMemo(() => {
    if (filter !== "attention" || !totals) return 0;
    return Math.max(0, totals.totalProjects - visibleCards.length);
  }, [filter, totals, visibleCards.length]);

  // Auto-open cross-project NeedsYou queue ONCE on desktop when there are pending items and dock is empty/closed.
  useEffect(() => {
    if (autoOpenedDockRef.current) return;
    if (!studio || !v3) return;
    if (typeof window !== "undefined" && window.innerWidth < 1024) return;
    const hasPending = v3.needsYouItems.length > 0;
    const dockClosedAndEmpty =
      !studio.rightDockOpen && (studio.rightDockTabs?.length ?? 0) === 0;
    if (hasPending && dockClosedAndEmpty) {
      autoOpenedDockRef.current = true;
      studio.openRightDockPane?.({
        kind: "needs_you_queue",
        title: "待我拍板",
        payload: {},
      });
    }
  }, [studio, v3]);

  const handleEnterBoard = (projectId: string) => {
    if (v3) {
      v3.enterProjectBoard(projectId, { navigationMode: "drill" });
    } else {
      studio?.openProjectView(projectId, "overview", { navigationMode: "drill" });
    }
  };

  const handleEnterComm = (projectId: string) => {
    if (v3) {
      v3.enterProjectComm(projectId, { navigationMode: "drill" });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "drill" });
    }
  };

  const handleOpenNeedsYou = () => {
    studio?.openRightDockPane?.({
      kind: "needs_you_queue",
      title: "待我拍板",
      payload: {},
    });
  };

  if (isWorkspaceEmpty) {
    return (
      <div
        data-testid="global-overview-view"
        className="gs-v3-global-overview flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--gs-surface)] px-6 py-8"
      >
        <EmptyState
          testId="global-overview-empty"
          icon="grid-overview"
          title="暂无项目"
          description="创建第一个游戏项目，或导入本机已有工程目录开始协作研发。"
          primaryAction={{
            label: "新建项目",
            icon: "plus",
            onClick: () => studio?.openCreateProjectModal("idea"),
          }}
          secondaryAction={{
            label: "导入已有工程",
            icon: "folder-plus",
            onClick: () => studio?.openCreateProjectModal("import"),
          }}
        />
      </div>
    );
  }

  const kpiCount =
    totals &&
    ((totals.todaySpendUsd !== null && totals.todaySpendUsd !== undefined) ||
      (totals.budgetRemainingPct !== null && totals.budgetRemainingPct !== undefined))
      ? 5
      : 4;

  return (
    <div
      data-testid="global-overview-view"
      className="gs-v3-global-overview flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden bg-[var(--gs-surface)] px-4 py-3 lg:px-5 lg:py-4"
    >
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-3.5 lg:gap-4">
        {/* Filter bar + actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 lg:gap-3">
          <div className="w-full max-w-[320px] min-w-0">
            <SegmentedControl<GlobalOverviewFilter>
              options={FILTER_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
                testId: o.testId,
                indicator:
                  o.value === "needs_you" && (v3?.needsYouCount ?? 0) > 0
                    ? "warning"
                    : undefined,
              }))}
              value={filter}
              onChange={(next) => {
                v3?.setGlobalFilter(next);
                if (next === "needs_you" && !isCompact) {
                  handleOpenNeedsYou();
                }
              }}
              ariaLabel="项目筛选"
              size="md"
              testId="global-overview-filter"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="md"
              leadingIcon="refresh"
              loading={loading}
              onClick={() => void v3?.refreshOverview(filter)}
            >
              刷新
            </Button>
          </div>
        </div>

        {/* Neutral KPI summary strip (real data only) */}
        {totals ? (
          <div
            data-testid="global-overview-kpis"
            data-kpi-count={String(kpiCount)}
            className="gs-v3-global-kpi-grid"
          >
            <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
              <span className="gs-v3-global-kpi-label text-[11px] text-[var(--gs-text-muted)]">全部项目</span>
              <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                {totals.totalProjects}
              </span>
            </Card>
            <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
              <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                <StatusDot tone="success" size={6} />
                运行中 Agent
              </span>
              <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                {totals.runningAgents}
              </span>
            </Card>
            <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
              <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                <StatusDot tone={totals.attentionProjects > 0 ? "warning" : "neutral"} size={6} />
                需关注项目
              </span>
              <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                {totals.attentionProjects}
              </span>
            </Card>
            <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
              <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                <StatusDot tone={(v3?.needsYouCount ?? totals.needsYou) > 0 ? "warning" : "neutral"} size={6} />
                待我拍板
              </span>
              <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                {v3?.needsYouCount ?? totals.needsYou}
              </span>
            </Card>
            {totals.todaySpendUsd !== null && totals.todaySpendUsd !== undefined ? (
              <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
                <span className="gs-v3-global-kpi-label text-[11px] text-[var(--gs-text-muted)]">今日花费</span>
                <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                  ${totals.todaySpendUsd.toFixed(2)}
                </span>
              </Card>
            ) : totals.budgetRemainingPct !== null && totals.budgetRemainingPct !== undefined ? (
              <Card padding="sm" variant="default" className="gs-v3-global-kpi-card flex flex-col gap-1">
                <span className="gs-v3-global-kpi-label text-[11px] text-[var(--gs-text-muted)]">预算剩余</span>
                <span className="gs-v3-global-kpi-value text-[20px] font-semibold leading-6 tabular-nums text-[var(--gs-text-strong)]">
                  {totals.budgetRemainingPct}%
                </span>
              </Card>
            ) : null}
          </div>
        ) : null}

        {/* Content */}
        {filter === "needs_you" && isCompact ? (
          <Card padding="none" className="overflow-hidden">
            <Suspense
              fallback={
                <div className="p-4 text-xs text-[var(--gs-text-muted)]">正在加载待我拍板…</div>
              }
            >
              <LazyNeedsYouQueuePane />
            </Suspense>
          </Card>
        ) : error && !overview ? (
          <ErrorState
            title="加载全局总览失败"
            message={error}
            onRetry={() => void v3?.refreshOverview(filter)}
          />
        ) : loading && !overview ? (
          <SkeletonGroup
            label="正在加载全局总览"
            className="gs-v3-global-project-grid"
          >
            <Card padding="md"><SkeletonText lines={4} /></Card>
            <Card padding="md"><SkeletonText lines={4} /></Card>
            <Card padding="md"><SkeletonText lines={4} /></Card>
          </SkeletonGroup>
        ) : visibleCards.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title={
              filter === "attention"
                ? "当前没有需要关注的项目"
                : filter === "running"
                  ? "当前没有运行中的项目"
                  : filter === "needs_you"
                    ? "当前没有待你拍板的项目"
                    : "暂无匹配项目"
            }
            description="可以切换到「全部」查看工作室里的所有项目。"
            primaryAction={{
              label: "查看全部项目",
              variant: "secondary",
              onClick: () => v3?.setGlobalFilter("all"),
            }}
          />
        ) : (
          <>
            <div className="gs-v3-global-project-grid">
              {visibleCards.map((card) => (
                <ProjectPulseCard
                  key={card.pulse.projectId || card.pulse.id}
                  card={card}
                  expandedAttention={filter === "attention"}
                  needsYouCountOverride={
                    v3?.projectAttentionById?.[card.pulse.projectId || card.pulse.id]
                      ?.needsYouCount
                  }
                  onEnterBoard={handleEnterBoard}
                  onEnterComm={handleEnterComm}
                />
              ))}
            </div>

            {filter === "attention" && collapsedNormalCount > 0 ? (
              <div
                data-testid="global-overview-collapsed-normal"
                className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--gs-text-muted)]"
              >
                <span>已折叠其余 {collapsedNormalCount} 个正常或空闲项目</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => v3?.setGlobalFilter("all")}
                >
                  展开全部
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
