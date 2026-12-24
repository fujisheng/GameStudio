import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import type { MobileRootTab } from "../../../lib/mobile-navigation";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon, type StudioIconName } from "../../icons";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import { StatusDot } from "../../ui/StatusDot";

export interface MobileTabBarProps {
  activeTab: MobileRootTab;
  needsYouCount: number;
  runningAgentsCount: number;
  serverVersion?: string | null;
  wsStatus?: WsConnectionStatus;
  onSelectTab: (tab: MobileRootTab) => void;
  usage: SubscriptionUsageSummary | null;
  usageLoading: boolean;
  usageError: string | null;
  quotaOpen: boolean;
  suppressHover?: boolean;
  onQuotaOpenChange: (open: boolean) => void;
  onRefreshUsage: (forceRefresh?: boolean) => Promise<void> | void;
  onClearCooldown?: (poolKey: string) => Promise<void> | void;
  onOpenQuotaSettings: () => void;
}

const MOBILE_TABS: ReadonlyArray<{
  id: MobileRootTab;
  label: string;
  icon: StudioIconName;
  testId: string;
}> = [
  { id: "overview", label: "总览", icon: "grid-overview", testId: "mobile-tab-overview" },
  { id: "project", label: "项目", icon: "kanban", testId: "mobile-tab-project" },
  { id: "triage", label: "拍板", icon: "inbox", testId: "mobile-tab-triage" },
  { id: "me", label: "我的", icon: "user", testId: "mobile-tab-me" },
];

/**
 * UI v3 移动端底部 4 Tab 栏（总览 / 项目 / 拍板 / 我的）与顶部额度细条。
 * 看板 ↔ 沟通切换仅位于项目内 P-B 分段控件，不在底部 Tab 中出现。
 */
export function MobileTabBar({
  activeTab,
  needsYouCount,
  runningAgentsCount,
  serverVersion = null,
  wsStatus,
  onSelectTab,
  usage,
  usageLoading,
  usageError,
  quotaOpen,
  suppressHover = false,
  onQuotaOpenChange,
  onRefreshUsage,
  onClearCooldown,
  onOpenQuotaSettings,
}: MobileTabBarProps) {
  const connTone =
    wsStatus === "connecting"
      ? "warning"
      : wsStatus === "disconnected"
        ? "danger"
        : "success";
  const connLabel =
    wsStatus === "connecting"
      ? "重连中"
      : wsStatus === "disconnected"
        ? "已断开"
        : "在线";

  return (
    <nav
      data-testid="mobile-tab-bar"
      aria-label="移动端底部导航"
      className="gs-v3-mobile-tabbar lg:hidden shrink-0 w-full border-t border-[var(--gs-border)] bg-[var(--gs-surface)] pb-safe-flush"
    >
      {/* 26px thin status & quota strip */}
      <div
        data-testid="mobile-tab-bar-quota-strip"
        className="flex h-[26px] items-center justify-between gap-2 border-b border-[var(--gs-hairline,var(--gs-border))] bg-[var(--gs-surface-subtle)] px-3 text-[10.5px] text-[var(--gs-text-muted)]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <StatusDot tone={connTone} size={6} />
          <span className="shrink-0">{connLabel}</span>
          <span aria-hidden="true" className="text-[var(--gs-text-subtle)]">
            ·
          </span>
          <span className="shrink-0 tabular-nums">{runningAgentsCount} 运行中</span>
          {serverVersion ? (
            <>
              <span aria-hidden="true" className="text-[var(--gs-text-subtle)]">
                ·
              </span>
              <span className="truncate font-mono text-[10px] text-[var(--gs-text-subtle)]">
                v{serverVersion.replace(/^v/, "")}
              </span>
            </>
          ) : null}
        </div>

        <SubscriptionQuotaEntry
          variant="statusbar"
          testIdPrefix="subscription-quota"
          usage={usage}
          loading={usageLoading}
          error={usageError}
          open={quotaOpen}
          suppressHover={suppressHover}
          onOpenChange={onQuotaOpenChange}
          onRefresh={onRefreshUsage}
          onClearCooldown={onClearCooldown}
          onOpenQuotaSettings={onOpenQuotaSettings}
        />
      </div>

      {/* 4 equal bottom tabs */}
      <div className="grid h-[52px] w-full grid-cols-4 items-stretch px-1">
        {MOBILE_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const showBadge = tab.id === "triage" && needsYouCount > 0;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={tab.testId}
              data-active={isActive ? "true" : "false"}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelectTab(tab.id)}
              className={`relative flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg transition-colors active:scale-[0.98] ${
                isActive
                  ? "text-[var(--gs-accent-text,var(--gs-accent))]"
                  : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <StudioIcon
                  name={tab.icon}
                  size="md"
                  weight={isActive ? "bold" : "regular"}
                />
                {showBadge ? (
                  <span
                    data-testid="mobile-tab-triage-badge"
                    className="absolute -top-1.5 -right-2.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-[var(--gs-warning)] px-1 text-[9.5px] font-semibold leading-[15px] text-[var(--gs-bg)] tabular-nums"
                  >
                    {needsYouCount > 99 ? "99+" : needsYouCount}
                  </span>
                ) : null}
              </span>
              <span
                className={`truncate text-[10.5px] leading-tight ${
                  isActive ? "font-semibold" : "font-medium"
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
