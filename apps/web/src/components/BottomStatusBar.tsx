import type {
  StudioPluginRecord,
  SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { useStatusBarItems } from "../lib/plugins";
import type { WsConnectionStatus } from "../lib/ws";
import { StudioIcon } from "./icons";
import { SubscriptionQuotaEntry } from "./SubscriptionQuotaEntry";
import { StatusDot } from "./ui/StatusDot";

export interface BottomStatusBarProps {
  studioPlugins?: ReadonlyArray<StudioPluginRecord>;
  isMobileViewport?: boolean;
  wsStatus?: WsConnectionStatus;
  runningAgentsCount?: number;
  serverVersion?: string | null;
  needsYouCount?: number;
  onOpenNotifications?: () => void;
  usage: SubscriptionUsageSummary | null;
  loading: boolean;
  error: string | null;
  open: boolean;
  suppressHover?: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: (forceRefresh?: boolean) => Promise<void> | void;
  onClearCooldown?: (poolKey: string) => Promise<void> | void;
  onOpenQuotaSettings: () => void;
}

export function BottomStatusBar({
  studioPlugins,
  isMobileViewport = false,
  wsStatus,
  runningAgentsCount = 0,
  serverVersion = null,
  needsYouCount = 0,
  onOpenNotifications,
  usage,
  loading,
  error,
  open,
  suppressHover = false,
  onOpenChange,
  onRefresh,
  onClearCooldown,
  onOpenQuotaSettings,
}: BottomStatusBarProps) {
  const statusItems = useStatusBarItems(studioPlugins, {
    isMobile: isMobileViewport,
  });
  const leftItems = statusItems.filter((item) => item.alignment === "left");
  const rightItems = statusItems.filter((item) => item.alignment === "right");

  const connLabel =
    wsStatus === "connecting"
      ? "重连中"
      : wsStatus === "disconnected"
        ? "已断开"
        : "已连接";
  const connTone =
    wsStatus === "connecting"
      ? "warning"
      : wsStatus === "disconnected"
        ? "danger"
        : "success";

  return (
    <footer
      role="contentinfo"
      aria-label="底部状态栏"
      data-testid="bottom-status-bar"
      className="gs-bottom-status-bar gs-v3-statusbar box-border flex w-full shrink-0 items-center justify-between gap-2 overflow-x-auto overflow-y-hidden px-2 py-0.5 text-[11px] text-[var(--gs-text-muted)] min-h-[28px] lg:h-[26px] lg:min-h-[26px] lg:px-2.5 lg:py-0 pb-[max(2px,env(safe-area-inset-bottom,0px))] lg:pb-0"
    >
      <div
        data-testid="status-bar-left"
        className="flex min-w-0 items-center gap-2"
      >
        {wsStatus ? (
          <span
            data-testid="status-bar-connection"
            className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]"
          >
            <StatusDot tone={connTone} size={6} />
            <span>{connLabel}</span>
            <span className="text-[var(--gs-text-subtle)]">·</span>
            <span className="tabular-nums">{runningAgentsCount} 运行中</span>
            {serverVersion ? (
              <>
                <span className="text-[var(--gs-text-subtle)]">·</span>
                <span className="font-mono text-[10.5px] text-[var(--gs-text-subtle)]">
                  v{serverVersion.replace(/^v/, "")}
                </span>
              </>
            ) : null}
          </span>
        ) : null}

        {leftItems.map((entry) => (
          <div
            key={entry.id}
            data-testid={entry.item.testId ?? `status-bar-item-${entry.item.id}`}
            className="flex shrink-0 items-center"
          >
            {entry.item.render({
              isMobile: isMobileViewport,
              record: entry.record,
            })}
          </div>
        ))}
      </div>

      <div
        data-testid="status-bar-right"
        className="flex shrink-0 items-center gap-1.5"
      >
        {rightItems.map((entry) => (
          <div
            key={entry.id}
            data-testid={entry.item.testId ?? `status-bar-item-${entry.item.id}`}
            className="flex shrink-0 items-center"
          >
            {entry.item.render({
              isMobile: isMobileViewport,
              record: entry.record,
            })}
          </div>
        ))}

        {/* Default built-in quota contribution */}
        <SubscriptionQuotaEntry
          variant="statusbar"
          testIdPrefix="subscription-quota"
          usage={usage}
          loading={loading}
          error={error}
          open={open}
          suppressHover={suppressHover}
          onOpenChange={onOpenChange}
          onRefresh={onRefresh}
          onClearCooldown={onClearCooldown}
          onOpenQuotaSettings={onOpenQuotaSettings}
        />

        <button
          type="button"
          data-testid="status-bar-notifications-trigger"
          aria-label="通知中心"
          title={needsYouCount > 0 ? `通知中心（${needsYouCount} 项待拍板）` : "通知中心"}
          onClick={onOpenNotifications}
          className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        >
          <StudioIcon name="bell" size="xs" />
          {needsYouCount > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-[var(--gs-warning)]"
            />
          ) : null}
        </button>
      </div>
    </footer>
  );
}
