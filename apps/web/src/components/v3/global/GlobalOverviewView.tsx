import { Suspense, lazy, useMemo } from "react";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { GlobalOverviewFilter } from "../../../lib/v3/workspace-state";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { FilterTrigger } from "../../ui/FilterTrigger";
import { IconActionButton } from "../../ui/IconActionButton";
import { InlineMenu } from "../pages/PageHeader";
import { useIsCompactViewport } from "../../ui/Sheet";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { StudioIcon, type StudioIconName } from "../../icons";
import { RightDockUtilityCluster } from "../../right-dock";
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
  const rightDock = useOptionalRightDockActions();
  const isCompact = useIsCompactViewport();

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

  if (isWorkspaceEmpty) {
    return (
      <div
        data-testid="global-overview-view"
        className="gs-v3-global-overview flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="global-page-header"
          className="gs-v2-page-header hidden lg:flex"
        >
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              全部项目
            </h1>
            <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">
              ·
            </span>
            <span className="truncate text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              跨项目进度、风险与待拍板汇总
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="workspace-header-new-project"
              onClick={() => studio?.openCreateProjectModal("idea")}
              className="inline-flex h-[28px] items-center gap-1 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] transition hover:opacity-90"
            >
              <StudioIcon name="plus" size="xs" />
              <span>新建项目</span>
            </button>
            <RightDockUtilityCluster showDivider />
          </div>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-8">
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
      </div>
    );
  }

  const hasTodaySpend =
    totals?.todaySpendUsd !== null && totals?.todaySpendUsd !== undefined;
  const hasBudgetRemaining =
    totals?.budgetRemainingPct !== null && totals?.budgetRemainingPct !== undefined;
  const kpiCount = 4;

  const studioTools: ReadonlyArray<{
    id: string;
    label: string;
    icon: StudioIconName;
    testId: string;
    visible: boolean;
    onClick: () => void;
  }> = [
    {
      id: "global_chat",
      label: "全局调度",
      icon: "message",
      testId: "global-tool-global-chat",
      visible: true,
      onClick: () => studio?.setActiveTab("global_chat", { navigationMode: "drill" }),
    },
    {
      id: "discussions",
      label: "方案讨论室",
      icon: "chat-outline",
      testId: "global-tool-discussions",
      visible: true,
      onClick: () => studio?.setActiveTab("discussions", { navigationMode: "drill" }),
    },
    {
      id: "workflows",
      label: "工作流编排",
      icon: "git-branch",
      testId: "global-tool-workflows",
      visible: true,
      onClick: () => studio?.setActiveTab("workflows", { navigationMode: "drill" }),
    },
    {
      id: "studio",
      label: "创作工作室",
      icon: "sparkles",
      testId: "global-tool-studio",
      visible: true,
      onClick: () => studio?.setActiveTab("studio", { navigationMode: "drill" }),
    },
    {
      id: "member_templates",
      label: "角色模板",
      icon: "blocks",
      testId: "global-tool-templates",
      visible: studio?.orgFeatureFlags?.org_member_templates_v1 !== false,
      onClick: () => studio?.setActiveTab("member_templates", { navigationMode: "drill" }),
    },
    {
      id: "users",
      label: "用户与权限",
      icon: "shield",
      testId: "global-tool-users",
      visible: Boolean(studio?.can?.("user_manage")),
      onClick: () => studio?.setActiveTab("users", { navigationMode: "drill" }),
    },
    {
      id: "nodes",
      label: "节点与治理",
      icon: "server",
      testId: "global-tool-nodes",
      visible: true,
      onClick: () => studio?.setActiveTab("nodes", { navigationMode: "drill" }),
    },
  ];

  const activeFilterLabel =
    FILTER_OPTIONS.find((o) => o.value === filter)?.label ?? "全部";

  return (
    <div
      data-testid="global-overview-view"
      className="gs-v3-global-overview flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Desktop 48px PageHeader aligned with Multica layout */}
      <header
        data-testid="global-page-header"
        data-v3-title-row="true"
        className="gs-v2-page-header hidden lg:flex h-[48px]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            全部项目
          </h1>
          <InlineMenu
            align="start"
            testId="global-filter-menu"
            trigger={(tp) => (
              <FilterTrigger
                {...tp}
                label={filter === "all" ? "筛选" : activeFilterLabel}
                active={filter !== "all"}
                testId="global-filter-trigger"
              />
            )}
            items={FILTER_OPTIONS.map((opt) => ({
              id: opt.value,
              label: opt.label,
              testId: `global-filter-option-${opt.value}`,
              onSelect: () => v3?.setGlobalFilter(opt.value),
            }))}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <InlineMenu
            align="end"
            testId="global-studio-tools-menu"
            trigger={(tp) => (
              <FilterTrigger
                {...tp}
                icon="wrench"
                label="工作室工具"
                testId="global-studio-tools-trigger"
              />
            )}
            items={studioTools
              .filter((t) => t.visible)
              .map((tool) => ({
                id: tool.id,
                label: tool.label,
                icon: tool.icon,
                testId: tool.testId,
                onSelect: tool.onClick,
              }))}
          />
          <IconActionButton
            icon="zap"
            label="全局执行队列"
            testId="global-open-queue-btn"
            onClick={() =>
              (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
                kind: "global_queue",
                title: "执行队列",
                payload: {},
              })
            }
          />
          <IconActionButton
            icon="refresh"
            label="刷新全局总览"
            loading={loading}
            onClick={() => void v3?.refreshOverview(filter)}
          />
          <button
            type="button"
            data-testid="workspace-header-new-project"
            onClick={() => studio?.openCreateProjectModal("idea")}
            className="inline-flex h-[28px] items-center gap-1 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] transition hover:opacity-90"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建项目</span>
          </button>
          <RightDockUtilityCluster showDivider />
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3 lg:px-6 lg:py-5">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
          {/* Mobile filter & refresh actions */}
          <div className="flex items-center justify-between gap-2 lg:hidden">
            <InlineMenu
              align="start"
              trigger={(tp) => (
                <FilterTrigger
                  {...tp}
                  label={activeFilterLabel}
                  active={filter !== "all"}
                  testId="global-filter-trigger-mobile"
                />
              )}
              items={FILTER_OPTIONS.map((opt) => ({
                id: opt.value,
                label: opt.label,
                onSelect: () => v3?.setGlobalFilter(opt.value),
              }))}
            />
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

          {/* 4 Clickable Neutral KPI cards (real data only) */}
          {totals ? (
            <div
              data-testid="global-overview-kpis"
              data-kpi-count={String(kpiCount)}
              className="gs-v3-global-kpi-grid"
            >
              <button
                type="button"
                data-testid="global-filter-tab-all"
                data-active={filter === "all" ? "true" : "false"}
                aria-pressed={filter === "all"}
                onClick={() => v3?.setGlobalFilter("all")}
                className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
              >
                <span className="gs-v3-global-kpi-label text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  全部项目
                </span>
                <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {totals.totalProjects}
                </span>
              </button>
              <button
                type="button"
                data-testid="global-filter-tab-running"
                data-active={filter === "running" ? "true" : "false"}
                aria-pressed={filter === "running"}
                onClick={() => v3?.setGlobalFilter("running")}
                className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
              >
                <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StatusDot tone="success" size={6} />
                  运行中 Agent
                </span>
                <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {totals.runningAgents}
                </span>
              </button>
              <button
                type="button"
                data-testid="global-filter-tab-needs_you"
                data-active={filter === "needs_you" ? "true" : "false"}
                aria-pressed={filter === "needs_you"}
                onClick={() => v3?.setGlobalFilter("needs_you")}
                className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
              >
                <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StatusDot
                    tone={(v3?.needsYouCount ?? totals.needsYou) > 0 ? "warning" : "neutral"}
                    size={6}
                  />
                  待我拍板
                </span>
                <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {v3?.needsYouCount ?? totals.needsYou}
                </span>
              </button>
              {hasTodaySpend ? (
                <button
                  type="button"
                  data-testid="global-filter-tab-attention"
                  data-active={filter === "attention" ? "true" : "false"}
                  aria-pressed={filter === "attention"}
                  onClick={() => v3?.setGlobalFilter("attention")}
                  className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
                >
                  <span className="gs-v3-global-kpi-label text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                    今日花费
                  </span>
                  <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                    ${totals.todaySpendUsd!.toFixed(2)}
                  </span>
                </button>
              ) : hasBudgetRemaining ? (
                <button
                  type="button"
                  data-testid="global-filter-tab-attention"
                  data-active={filter === "attention" ? "true" : "false"}
                  aria-pressed={filter === "attention"}
                  onClick={() => v3?.setGlobalFilter("attention")}
                  className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
                >
                  <span className="gs-v3-global-kpi-label text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                    预算剩余
                  </span>
                  <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                    {totals.budgetRemainingPct}%
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="global-filter-tab-attention"
                  data-active={filter === "attention" ? "true" : "false"}
                  aria-pressed={filter === "attention"}
                  onClick={() => v3?.setGlobalFilter("attention")}
                  className="gs-v2-kpi-card gs-v3-global-kpi-card gs-squircle flex flex-col items-stretch overflow-hidden gap-1 text-left transition cursor-pointer"
                >
                  <span className="gs-v3-global-kpi-label flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <StatusDot tone={totals.attentionProjects > 0 ? "warning" : "neutral"} size={6} />
                    需关注项目
                  </span>
                  <span className="gs-v3-global-kpi-value gs-type-title-lg font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                    {totals.attentionProjects}
                  </span>
                </button>
              )}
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
                  className="gs-ring-hairline gs-squircle flex items-center justify-between gap-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-2.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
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
    </div>
  );
}
