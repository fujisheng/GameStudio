import { useMemo } from "react";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { GlobalOverviewFilter } from "../../../lib/v3/workspace-state";
import { StudioIcon, type StudioIconName } from "../../icons";
import { CountBadge } from "../../ui/Badge";
import { StatusDot } from "../../ui/StatusDot";

interface NavRowProps {
  icon: StudioIconName;
  label: string;
  active?: boolean;
  count?: number;
  countTone?: "accent" | "warning" | "neutral";
  badge?: boolean;
  testId?: string;
  onClick: () => void;
}

function NavRow({
  icon,
  label,
  active = false,
  count,
  countTone = "neutral",
  badge = false,
  testId,
  onClick,
}: NavRowProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-active={active ? "true" : undefined}
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2 rounded-md border-0 px-2 text-left text-[13px] transition-colors ${
        active
          ? "bg-[var(--surface-selected,var(--gs-accent-soft))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          : "bg-transparent text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
      }`}
    >
      <StudioIcon
        name={icon}
        size="sm"
        className={active ? "shrink-0 text-[var(--foreground,var(--gs-text-strong))]" : "shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 ? (
        badge ? (
          <CountBadge count={count} tone={countTone} size="sm" />
        ) : (
          <span className="text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {count}
          </span>
        )
      ) : null}
    </button>
  );
}

/**
 * UI v3 全局态左侧边栏（ProjectSidebar 在 global_board / global_home / 其他全局页时挂载）。
 */
export function GlobalSidebar() {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  const sortedProjects = useMemo(() => {
    const projects = studio?.projects ?? [];
    const pinnedSet = new Set(v3?.pinnedProjectIds ?? []);
    return [...projects].sort((a, b) => {
      const pa = pinnedSet.has(a.id) ? 0 : 1;
      const pb = pinnedSet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return b.priority - a.priority;
    });
  }, [studio?.projects, v3?.pinnedProjectIds]);

  const pulseById = useMemo(() => {
    return new Map(
      (studio?.dispatchOverview.projects ?? []).map((p) => [p.projectId, p]),
    );
  }, [studio?.dispatchOverview.projects]);

  if (!studio) return null;

  const activeTab = studio.activeTab;
  const globalFilter: GlobalOverviewFilter = v3?.globalFilter ?? "all";
  const totals = v3?.overview?.totals;
  const isOverviewTab = activeTab === "global_board" || activeTab === "global_home";

  const selectFilter = (filter: GlobalOverviewFilter) => {
    if (v3) {
      v3.openGlobalOverview(filter);
    } else {
      studio.setActiveTab("global_board");
    }
  };

  return (
    <div
      data-testid="global-sidebar"
      className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-3"
    >
      {/* Header */}
      <div className="px-1.5">
        <div className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)]">
          全局总览
        </div>
        <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
          工作室项目与跨项目协作
        </div>
      </div>

      {/* Filters */}
      <section className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[11px] font-medium text-[var(--gs-text-subtle)]">
          视图筛选
        </div>
        <NavRow
          icon="grid-overview"
          label="全部项目"
          active={isOverviewTab && globalFilter === "all"}
          count={totals?.totalProjects ?? studio.projects.length}
          countTone="neutral"
          testId="global-sidebar-filter-all"
          onClick={() => selectFilter("all")}
        />
        <NavRow
          icon="alert-triangle"
          label="需关注"
          active={isOverviewTab && globalFilter === "attention"}
          count={totals?.attentionProjects ?? 0}
          countTone="warning"
          testId="global-sidebar-filter-attention"
          onClick={() => selectFilter("attention")}
        />
        <NavRow
          icon="activity"
          label="运行中"
          active={isOverviewTab && globalFilter === "running"}
          count={totals?.runningProjects ?? 0}
          countTone="accent"
          testId="global-sidebar-filter-running"
          onClick={() => selectFilter("running")}
        />
        <NavRow
          icon="inbox"
          label="跨项目待拍板"
          active={activeTab === "triage" || activeTab === "inbox"}
          count={v3?.needsYouCount ?? totals?.needsYou ?? 0}
          countTone="warning"
          badge
          testId="global-sidebar-needs-you"
          onClick={() => {
            studio.openRightDockPane({
              kind: "needs_you_queue",
              title: "待我拍板",
              payload: {},
            });
          }}
        />
      </section>

      {/* Quick project jump */}
      <section className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between px-2 pb-1">
          <span className="text-[11px] font-medium text-[var(--gs-text-subtle)]">
            快速进入项目
          </span>
          {studio.can("project_manage") ? (
            <button
              type="button"
              data-testid="sidebar-new-project-button"
              onClick={() => studio.openCreateProjectModal("idea")}
              aria-label="新建项目"
              className="rounded p-0.5 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
            >
              <StudioIcon name="plus" size="xs" />
            </button>
          ) : null}
        </div>
        {sortedProjects.length === 0 ? (
          <div className="px-2 py-2 text-[12px] text-[var(--gs-text-subtle)]">
            暂无项目
          </div>
        ) : (
          sortedProjects.map((proj) => {
            const attn = v3?.projectAttentionById?.[proj.id];
            const dp = pulseById.get(proj.id);
            const isNeedsYou = attn
              ? attn.hasNeedsYou
              : (dp?.pendingDecisionCount ?? 0) > 0;
            const isRunning = attn
              ? attn.isRunning
              : (dp?.runningCount ?? dp?.activeWorkersCount ?? 0) > 0;
            const pinned = v3?.pinnedProjectIds.includes(proj.id) ?? false;
            return (
              <button
                key={proj.id}
                type="button"
                onClick={() => studio.openProjectView(proj.id, "overview", { navigationMode: "peer" })}
                className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-[var(--gs-text)] transition-colors hover:bg-[var(--gs-surface-hover)]"
              >
                <StatusDot
                  tone={isNeedsYou ? "warning" : isRunning ? "success" : "neutral"}
                  size={6}
                  pulse={isRunning}
                />
                <span className="min-w-0 flex-1 truncate">{proj.name}</span>
                {pinned ? (
                  <StudioIcon name="pin" size="xs" className="shrink-0 text-[var(--gs-text-subtle)]" />
                ) : null}
              </button>
            );
          })
        )}
      </section>

      {/* Studio entries */}
      <section className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[11px] font-medium text-[var(--gs-text-subtle)]">
          工作室
        </div>
        <NavRow
          icon="sparkles"
          label="全局调度"
          active={activeTab === "global_chat"}
          testId="global-sidebar-nav-global-chat"
          onClick={() => studio.setActiveTab("global_chat")}
        />
        <NavRow
          icon="lightbulb"
          label="方案讨论室"
          active={activeTab === "discussions"}
          onClick={() => studio.setActiveTab("discussions")}
        />
        <NavRow
          icon="git-branch"
          label="工作流编排"
          active={activeTab === "workflows"}
          onClick={() => studio.setActiveTab("workflows")}
        />
        <NavRow
          icon="wand"
          label="创作工作室"
          active={activeTab === "studio"}
          onClick={() => studio.setActiveTab("studio")}
        />
      </section>

      {/* Admin entries */}
      <section className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[11px] font-medium text-[var(--gs-text-subtle)]">
          管理
        </div>
        <NavRow
          icon="blocks"
          label="成员模板与能力"
          active={activeTab === "member_templates" || activeTab === "capabilities"}
          onClick={() => studio.setActiveTab("member_templates")}
        />
        {studio.can("user_manage") ? (
          <NavRow
            icon="users"
            label="用户与权限"
            active={activeTab === "users"}
            testId="sidebar-users-rbac"
            onClick={() => studio.setActiveTab("users")}
          />
        ) : null}
        <NavRow
          icon="server"
          label="节点与治理"
          active={activeTab === "nodes"}
          testId="nav-nodes"
          onClick={() => studio.setActiveTab("nodes")}
        />
      </section>

      {/* Bottom supervisor summary card */}
      <div className="mt-auto rounded-[10px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] p-2.5">
        <div className="flex items-center gap-2">
          <StatusDot
            tone={studio.wsStatus === "connected" ? "success" : "warning"}
            size={7}
          />
          <span className="text-[12px] font-medium text-[var(--gs-text-strong)]">
            工作室总管
          </span>
        </div>
        <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-[var(--gs-text-muted)]">
          {studio.dispatchOverview.globalThread?.latestDigest?.trim() ||
            `当前 ${totals?.runningAgents ?? 0} 个运行中 Agent，${v3?.needsYouCount ?? 0} 项待拍板。`}
        </p>
      </div>
    </div>
  );
}
