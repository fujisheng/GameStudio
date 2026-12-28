import {
  GLOBAL_COLLAB_STUDIO_ENTRIES,
  getVisibleGlobalTeamTools,
} from "../../../lib/domains/domain-registry";
import {
  useOptionalStudioAuth,
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
} from "../../../lib/stores/contexts";
import type { StudioTab } from "../../../lib/stores/types";
import { StudioIcon, type StudioIconName } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";

export interface MobileStudioPagesListProps {
  onNavigate?: (tab: StudioTab) => void;
  onBack?: () => void;
  canManageUsers?: boolean;
  needsYouCount?: number;
  discussionsCount?: number;
  workflowsCount?: number;
  nodesOnlineCount?: number;
}

interface StudioPageEntry {
  id: StudioTab;
  label: string;
  description: string;
  icon: StudioIconName;
  group: "跨项目协作" | "平台与治理";
}

/**
 * UI v3 / 3+1 移动端工作室级工具入口（由 RailDomainRegistry 单源驱动）。
 */
export function MobileStudioPagesList({
  onNavigate,
  onBack,
  canManageUsers,
  needsYouCount,
  discussionsCount: _discussionsCount,
  workflowsCount,
  nodesOnlineCount,
}: MobileStudioPagesListProps) {
  const auth = useOptionalStudioAuth();
  const data = useOptionalStudioDataCaches();
  const nav = useOptionalStudioNavigation();

  const resolvedNeedsYou = needsYouCount ?? 0;
  const resolvedNodesOnline =
    nodesOnlineCount ??
    (data?.runners ? data.runners.filter((r) => r.status === "online").length : 0);
  const resolvedCanManageUsers =
    canManageUsers ?? (typeof auth?.can === "function" ? auth.can("user_manage") : true);
  const MOBILE_PLATFORM_ORDER: ReadonlyArray<string> = [
    "workflows",
    "capabilities",
    "member_templates",
    "nodes",
    "users",
  ];
  const orderedPlatformTools = [...getVisibleGlobalTeamTools(resolvedCanManageUsers)].sort(
    (a, b) =>
      MOBILE_PLATFORM_ORDER.indexOf(a.id) - MOBILE_PLATFORM_ORDER.indexOf(b.id),
  );
  const visibleEntries: ReadonlyArray<StudioPageEntry> = [
    ...GLOBAL_COLLAB_STUDIO_ENTRIES.map((entry) => ({
      ...entry,
      group: "跨项目协作" as const,
    })),
    ...orderedPlatformTools.map((tool) => ({
      id: tool.id,
      label: tool.label,
      description: tool.mobileDesc,
      icon: tool.mobileIcon,
      group: "平台与治理" as const,
    })),
  ];

  const badgeFor = (id: StudioTab): { text: string; tone: "warning" | "neutral" | "success" } | null => {
    if (id === "triage" && resolvedNeedsYou > 0) {
      return { text: String(resolvedNeedsYou), tone: "warning" };
    }
    if (id === "workflows" && (workflowsCount ?? 0) > 0) {
      return { text: String(workflowsCount), tone: "neutral" };
    }
    if (id === "nodes" && resolvedNodesOnline > 0) {
      return { text: `${resolvedNodesOnline} 在线`, tone: "success" };
    }
    return null;
  };

  const handleSelect = (tab: StudioTab) => {
    if (onNavigate) {
      onNavigate(tab);
      return;
    }
    nav?.setActiveTab(tab, { navigationMode: "peer" });
  };

  const groups: ReadonlyArray<"跨项目协作" | "平台与治理"> = ["跨项目协作", "平台与治理"];

  return (
    <div
      data-testid="mobile-studio-pages-list"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <div className="gs-mob-control-bar shrink-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {onBack ? (
            <button
              type="button"
              data-testid="mobile-studio-pages-back"
              aria-label="返回"
              onClick={onBack}
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="arrow-left" size="sm" strokeWidth={1.6} />
            </button>
          ) : null}
          <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            全部项目与工作室
          </h1>
        </div>
        <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
          {visibleEntries.length} 项
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-4 py-3">
      {groups.map((group) => (
        <section
          key={group}
          data-testid={
            group === "跨项目协作"
              ? "mobile-studio-group-collab"
              : "mobile-studio-group-platform"
          }
          className="space-y-1.5 min-w-0"
        >
          <div className="px-1 text-[11px] font-semibold text-[var(--gs-text-muted)]">
            {group}
          </div>
          <div className="overflow-hidden rounded-[10px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] divide-y divide-[var(--border,var(--gs-border))]">
            {visibleEntries.filter((entry) => entry.group === group).map((entry) => {
              const badge = badgeFor(entry.id);
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-testid={`mobile-studio-page-${entry.id}`}
                  onClick={() => handleSelect(entry.id)}
                  className="flex min-h-[58px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                      <StudioIcon name={entry.icon} size="sm" strokeWidth={1.6} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        {entry.label}
                      </div>
                      <div className="truncate text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {entry.description}
                      </div>
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    {entry.id === "triage" && resolvedNeedsYou > 0 ? (
                      <span
                        data-testid="mobile-studio-page-triage-dot"
                        aria-label="有待拍板事项"
                        className="gs-mob-other-dot"
                      />
                    ) : badge ? (
                      badge.tone === "success" ? (
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--success,var(--gs-success))] tabular-nums">
                          <StatusDot tone="success" size={6} />
                          <span>{badge.text}</span>
                        </span>
                      ) : (
                        <span className="text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                          {badge.text}
                        </span>
                      )
                    ) : null}
                    <StudioIcon name="chevron-right" size="sm" tone="muted" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      </div>
    </div>
  );
}
