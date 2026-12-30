import { useMemo, useRef, useState } from "react";
import {
  clampProgressPct,
  computeProjectProgressSummary,
  resolveProjectMilestoneSummary,
  type Project,
} from "@gamestudio/protocol";
import { PROJECT_ENGINE_LABELS } from "../../../lib/domains/domain-registry";
import { useMobileTabScrollRestore } from "../../../lib/mobile-navigation";
import {
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
} from "../../../lib/stores/contexts";
import {
  getMobileProjectBadgeTone,
  getProjectInitial,
} from "../../../lib/v3/project-presentation";
import { useScopedWorkItems } from "../../../lib/v3/use-scoped-work-items";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { EmptyState } from "../../ui/EmptyState";
import { StatusDot } from "../../ui/StatusDot";
import "../../../styles/v3/mobile-workbench.css";

export interface MobileProjectsTabViewProps {
  projects?: ReadonlyArray<Project>;
  activeScopeProjectId?: string | null;
  onOpenWorkbench: (projectId: string) => void;
  onSetProjectScope?: (projectId: string) => void;
  onOpenCreateProject?: () => void;
  onOpenCreatorStudio?: () => void;
  onOpenGovernance?: () => void;
}

type PulseFilter = "all" | "running" | "needs_you";

/**
 * Mobile v9.0 Tab 3 — 「项目」总览页。
 * 提供 3 段单容器脉搏条（活跃项目 / 运行中 Agent / 待我拍板，支持一键筛选与二次点击清除）、
 * 正圆徽标项目卡（含里程碑进度条与百分比、运行态点、条件琥珀待拍板徽标、设为作用域），
 * 点击卡片本体压栈进入单项目移动工作台（隐藏底部 Tab Bar）。
 */
export function MobileProjectsTabView({
  projects: projectsProp,
  activeScopeProjectId,
  onOpenWorkbench,
  onSetProjectScope,
  onOpenCreateProject,
  onOpenCreatorStudio,
  onOpenGovernance,
}: MobileProjectsTabViewProps) {
  const data = useOptionalStudioDataCaches();
  const nav = useOptionalStudioNavigation();
  const v3 = useOptionalWorkspaceV3();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [pulseFilter, setPulseFilter] = useState<PulseFilter>("all");

  useMobileTabScrollRestore("projects", scrollRef);

  const projects = projectsProp ?? data?.projects ?? [];
  const allScope = useMemo(() => ({ kind: "all" as const }), []);
  const scopedWork = useScopedWorkItems(allScope, projects, {
    enabled: projects.length > 0,
    includeDispatch: false,
    includeMembers: false,
  });

  const currentScopeProjectId =
    activeScopeProjectId !== undefined
      ? activeScopeProjectId
      : v3?.isAllProjectsScope
        ? null
        : nav?.selectedProjectId && nav.selectedProjectId !== "all"
          ? nav.selectedProjectId
          : null;

  const overviewByProjectId = useMemo(
    () =>
      new Map(
        (data?.dispatchOverview?.projects ?? []).map((item) => [item.projectId, item]),
      ),
    [data?.dispatchOverview?.projects],
  );

  const getRunningCount = (projectId: string) => {
    const ov = overviewByProjectId.get(projectId);
    const attn = v3?.projectAttentionById?.[projectId];
    const ovRunning = ov
      ? typeof ov.runningCount === "number"
        ? ov.runningCount
        : (ov.activeWorkersCount ?? 0)
      : 0;
    return Math.max(ovRunning, attn?.runningCount ?? 0);
  };

  const getNeedsCount = (projectId: string) => {
    const ov = overviewByProjectId.get(projectId);
    const attn = v3?.projectAttentionById?.[projectId];
    return Math.max(ov?.pendingDecisionCount ?? 0, attn?.needsYouCount ?? 0);
  };

  const metrics = useMemo(() => {
    let runningAgents = 0;
    let needsYou = 0;
    for (const proj of projects) {
      runningAgents += getRunningCount(proj.id);
      needsYou += getNeedsCount(proj.id);
    }
    return {
      activeProjects: projects.filter((p) => p.status !== "archived").length,
      runningAgents,
      needsYou,
    };
  }, [overviewByProjectId, projects, v3?.projectAttentionById]);

  const filteredProjects = useMemo(() => {
    if (pulseFilter === "all") return projects;
    return projects.filter((proj) => {
      if (pulseFilter === "running") return getRunningCount(proj.id) > 0;
      return getNeedsCount(proj.id) > 0;
    });
  }, [overviewByProjectId, projects, pulseFilter, v3?.projectAttentionById]);

  const handleTogglePulse = (segId: PulseFilter) => {
    if (segId === "all") {
      setPulseFilter("all");
      return;
    }
    setPulseFilter((prev) => (prev === segId ? "all" : segId));
  };

  return (
    <div
      ref={scrollRef}
      data-testid="mobile-projects-tab-view"
      data-mobile-scroll-root="true"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain bg-[var(--page-canvas,var(--gs-bg))] px-4 py-3 pb-[max(16px,env(safe-area-inset-bottom,0px))]"
    >
      {/* Compact 3-segment hairline-divided pulse strip */}
      <div
        data-testid="mobile-projects-pulse-strip"
        className="grid grid-cols-3 divide-x divide-[var(--border,var(--gs-border))] overflow-hidden gs-mob-elevated-card"
      >
        {(
          [
            { id: "all" as const, label: "活跃项目", value: metrics.activeProjects, tone: "neutral" },
            { id: "running" as const, label: "运行中", value: metrics.runningAgents, tone: "success" },
            { id: "needs_you" as const, label: "待我拍板", value: metrics.needsYou, tone: "warning" },
          ] as const
        ).map((seg) => {
          const active = pulseFilter === seg.id && seg.id !== "all";
          return (
            <button
              key={seg.id}
              type="button"
              data-testid={`mobile-projects-pulse-${seg.id}`}
              data-active={pulseFilter === seg.id ? "true" : "false"}
              aria-pressed={pulseFilter === seg.id}
              onClick={() => handleTogglePulse(seg.id)}
              className={`flex min-h-[60px] flex-col items-center justify-center gap-0.5 px-2 py-2.5 text-center transition-colors ${
                active
                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                  : "bg-transparent active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              }`}
            >
              <span className="text-[18px] font-bold leading-6 text-[var(--foreground,var(--gs-text-strong))] tabular-nums">
                {seg.value}
              </span>
              <span className="inline-flex max-w-full items-center gap-1 text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                {seg.value > 0 && seg.tone === "success" ? (
                  <StatusDot tone="success" size={6} />
                ) : null}
                {seg.value > 0 && seg.tone === "warning" ? (
                  <StatusDot tone="warning" size={6} />
                ) : null}
                <span className="truncate">{seg.label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {pulseFilter !== "all" ? (
        <div className="flex items-center justify-between px-0.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span>
            已筛选：{pulseFilter === "running" ? "运行中 Agent" : "待我拍板"}（{filteredProjects.length}）
          </span>
          <button
            type="button"
            data-testid="mobile-projects-clear-filter"
            onClick={() => setPulseFilter("all")}
            className="inline-flex min-h-[44px] items-center gap-1 border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="close" size="xs" />
            <span>清除筛选</span>
          </button>
        </div>
      ) : null}

      {/* Project cards */}
      {filteredProjects.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-10">
          <EmptyState
            testId="mobile-projects-empty"
            icon="folder-kanban"
            title={projects.length === 0 ? "暂无项目" : "当前筛选下暂无项目"}
            description={
              projects.length === 0
                ? "创建第一个游戏项目，或前往创意工作室快速启动。"
                : "点击上方脉搏指标或清除筛选查看全部项目。"
            }
            primaryAction={
              projects.length === 0 && onOpenCreateProject
                ? { label: "新建项目", icon: "plus", onClick: onOpenCreateProject }
                : pulseFilter !== "all"
                  ? { label: "显示全部", onClick: () => setPulseFilter("all") }
                  : undefined
            }
          />
        </div>
      ) : (
        <div data-testid="mobile-projects-list" className="flex flex-col gap-2.5">
          {filteredProjects.map((proj) => {
            const runningCount = getRunningCount(proj.id);
            const needsCount = getNeedsCount(proj.id);
            const isScoped = currentScopeProjectId === proj.id;
            const engineLabel = PROJECT_ENGINE_LABELS[proj.engineType] ?? proj.engineType;
            const projItems = (scopedWork.workItemsByProject.get(proj.id) ?? []).filter(
              (item) => item.archivedAt == null,
            );
            const milestone = resolveProjectMilestoneSummary(projItems);
            const progressSummary = computeProjectProgressSummary(projItems);
            const milestoneTitle = milestone ? milestone.item.title : "总进度";
            const doneCount = milestone ? milestone.doneCount : progressSummary.doneCount;
            const totalCount = milestone ? milestone.totalCount : progressSummary.totalCount;
            const progressPct = clampProgressPct(
              milestone
                ? milestone.progressPct
                : totalCount > 0
                  ? (doneCount / totalCount) * 100
                  : 0,
            );

            return (
              <div
                key={proj.id}
                data-testid={`mobile-project-card-${proj.id}`}
                className="flex min-w-0 flex-col gap-2.5 gs-mob-elevated-card p-3.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    data-testid={`mobile-project-open-${proj.id}`}
                    onClick={() => onOpenWorkbench(proj.id)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 overflow-hidden border-0 bg-transparent p-0 text-left"
                  >
                    <span
                      aria-hidden="true"
                      data-avatar-shape="circle"
                      className={`inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${getMobileProjectBadgeTone(proj.id)}`}
                    >
                      {getProjectInitial(proj)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                          {proj.name}
                        </span>
                        <span className="shrink-0 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium leading-[14px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {engineLabel}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <StatusDot tone={runningCount > 0 ? "success" : "neutral"} size={6} />
                          <span>{runningCount > 0 ? `${runningCount} 运行中` : "空闲"}</span>
                        </span>
                        {needsCount > 0 ? (
                          <span
                            data-testid={`mobile-project-needs-pill-${proj.id}`}
                            className="gs-mob-proj-needs-pill"
                          >
                            <StatusDot tone="warning" size={6} />
                            <span>{needsCount} 待拍板</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                  {onSetProjectScope ? (
                    <button
                      type="button"
                      data-testid={`mobile-project-scope-btn-${proj.id}`}
                      onClick={() => onSetProjectScope(proj.id)}
                      className={`inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-full border-0 px-3 text-[12px] font-medium transition-colors ${
                        isScoped
                          ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-strong))] active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      }`}
                    >
                      {isScoped ? <StudioIcon name="check" size="xs" /> : null}
                      <span>{isScoped ? "当前作用域" : "设为作用域"}</span>
                    </button>
                  ) : (
                    <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
                  )}
                </div>

                {/* Milestone progress bar + tabular percentage */}
                <button
                  type="button"
                  onClick={() => onOpenWorkbench(proj.id)}
                  data-testid={`mobile-project-progress-${proj.id}`}
                  className="flex w-full flex-col items-stretch gap-1 overflow-hidden border-0 bg-transparent p-0 text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span className="min-w-0 truncate">{milestoneTitle}</span>
                    <span className="shrink-0 font-mono tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                      {`${progressPct}% · ${doneCount}/${totalCount}`}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${proj.name} 进度`}
                    aria-valuenow={progressPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="gs-mob-proj-progress-track"
                  >
                    <div
                      className="gs-mob-proj-progress-fill"
                      data-complete={progressPct >= 100 && totalCount > 0 ? "true" : "false"}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Subtle footer shortcuts for zero-cut discoverability */}
      {onOpenCreatorStudio || onOpenGovernance ? (
        <div className="divide-y divide-[var(--border,var(--gs-border))] overflow-hidden gs-mob-elevated-card">
          {onOpenCreatorStudio ? (
            <button
              type="button"
              data-testid="mobile-projects-quick-creator-studio"
              onClick={onOpenCreatorStudio}
              className="flex min-h-[50px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))] active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name="wand" size="sm" />
                </span>
                <span>创意工作室</span>
              </span>
              <StudioIcon name="chevron-right" size="sm" tone="muted" />
            </button>
          ) : null}
          {onOpenGovernance ? (
            <button
              type="button"
              data-testid="mobile-projects-quick-governance"
              onClick={onOpenGovernance}
              className="flex min-h-[50px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))] active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name="shield" size="sm" />
                </span>
                <span>工作室治理</span>
              </span>
              <StudioIcon name="chevron-right" size="sm" tone="muted" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
