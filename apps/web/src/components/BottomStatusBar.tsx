import type {
  StudioPluginRecord,
  SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { useStatusBarItems } from "../lib/plugins";
import { SubscriptionQuotaEntry } from "./SubscriptionQuotaEntry";

export interface BottomStatusBarProps {
  studioPlugins?: ReadonlyArray<StudioPluginRecord>;
  isMobileViewport?: boolean;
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

  return (
    <footer
      role="contentinfo"
      aria-label="底部状态栏"
      data-testid="bottom-status-bar"
      className="gs-bottom-status-bar flex w-full shrink-0 items-center justify-between gap-2 overflow-x-auto overflow-y-hidden px-2 py-0.5 text-[11px] min-h-[28px] lg:h-[26px] lg:min-h-[26px] lg:px-2.5 lg:py-0 pb-[max(2px,env(safe-area-inset-bottom,0px))] lg:pb-0"
    >
      <div
        data-testid="status-bar-left"
        className="flex min-w-0 items-center gap-1.5"
      >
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
      </div>
    </footer>
  );
}
