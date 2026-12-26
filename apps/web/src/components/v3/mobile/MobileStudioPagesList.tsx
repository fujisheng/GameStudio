import { useOptionalStudio, type StudioTab } from "../../../lib/store";
import { StudioIcon, type StudioIconName } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";

export interface MobileStudioPagesListProps {
  onNavigate?: (tab: StudioTab) => void;
  onBack?: () => void;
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
  group: "协作" | "生产";
}

const STUDIO_PAGE_ENTRIES: ReadonlyArray<StudioPageEntry> = [
  {
    id: "global_chat",
    label: "全局调度对话",
    description: "跨项目 AI 总调度与全局任务队列",
    icon: "message",
    group: "协作",
  },
  {
    id: "triage",
    label: "收件箱与待我拍板",
    description: "集中处理审批决策、指派与待认领事项",
    icon: "inbox",
    group: "协作",
  },
  {
    id: "discussions",
    label: "方案讨论室",
    description: "跨项目方案对齐与决策记录沉淀",
    icon: "users",
    group: "协作",
  },
  {
    id: "workflows",
    label: "工作流编排",
    description: "多阶段自动化流水线与触发记录",
    icon: "git-branch",
    group: "生产",
  },
  {
    id: "studio",
    label: "创作工作室",
    description: "从灵感到玩法蓝图与试玩制作流程",
    icon: "sparkles",
    group: "生产",
  },
  {
    id: "nodes",
    label: "节点与治理",
    description: "执行器节点、资源锁与权限治理",
    icon: "server",
    group: "生产",
  },
  {
    id: "users",
    label: "用户与权限",
    description: "账号、角色与访问控制管理",
    icon: "shield-check",
    group: "生产",
  },
  {
    id: "member_templates",
    label: "角色模板库",
    description: "可复用的 Bot 与成员人设模板",
    icon: "bot",
    group: "生产",
  },
];

/**
 * UI v3 移动端工作室级页面入口（ext-m-global-workspace）。
 */
export function MobileStudioPagesList({
  onNavigate,
  onBack,
  needsYouCount,
  discussionsCount,
  workflowsCount,
  nodesOnlineCount,
}: MobileStudioPagesListProps) {
  const studio = useOptionalStudio();

  const resolvedNeedsYou = needsYouCount ?? 0;
  const resolvedNodesOnline =
    nodesOnlineCount ??
    (studio?.runners ? studio.runners.filter((r) => r.status === "online").length : 0);

  const badgeFor = (id: StudioTab): { text: string; tone: "warning" | "neutral" | "success" } | null => {
    if (id === "triage" && resolvedNeedsYou > 0) {
      return { text: String(resolvedNeedsYou), tone: "warning" };
    }
    if (id === "discussions" && (discussionsCount ?? 0) > 0) {
      return { text: String(discussionsCount), tone: "neutral" };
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
    studio?.setActiveTab(tab, { navigationMode: "peer" });
  };

  const groups: ReadonlyArray<"协作" | "生产"> = ["协作", "生产"];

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
            工作室工具
          </h1>
        </div>
        <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
          {STUDIO_PAGE_ENTRIES.length} 项
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-4 py-3">
      {groups.map((group) => (
        <section key={group} className="space-y-1.5 min-w-0">
          <div className="px-1 text-[11px] font-semibold text-[var(--gs-text-muted)]">
            {group}
          </div>
          <div className="overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface))] divide-y divide-[var(--border,var(--gs-border))]">
            {STUDIO_PAGE_ENTRIES.filter((entry) => entry.group === group).map((entry) => {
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
