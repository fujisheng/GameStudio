import { MOBILE_PRIMARY_TABS } from "../../../lib/domains/domain-registry";
import type { MobileRootTab } from "../../../lib/mobile-navigation";
import { triggerHapticFeedback } from "../../../lib/runtime";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import "../../../styles/mobile-v2.css";

export interface MobileTabBarProps {
  activeTab: MobileRootTab;
  needsYouCount: number;
  runningAgentsCount?: number;
  serverVersion?: string | null;
  wsStatus?: WsConnectionStatus;
  /** When true (pushed detail, full-screen chat, workbench, settings subpage, hyperlink sheet, keyboard open), collapses out of layout flow completely. */
  hidden?: boolean;
  onSelectTab: (tab: MobileRootTab) => void;
}

/**
 * GameStudio Mobile v9.0 bottom navigation bar:
 * exact 4 equal-width thumb-friendly tabs in order:
 * `沟通` (comm, default) · `收件箱` (inbox, sole amber numeric badge) · `项目` (projects) · `我` (me).
 */
export function MobileTabBar({
  activeTab,
  needsYouCount,
  hidden = false,
  onSelectTab,
}: MobileTabBarProps) {
  if (hidden) {
    return null;
  }

  const formattedBadge =
    needsYouCount > 99 ? "99+" : String(Math.max(0, needsYouCount));

  return (
    <nav
      data-testid="mobile-tab-bar"
      data-mobile-v9="true"
      aria-label="移动端底部导航"
      className="gs-v3-mobile-tabbar gs-mob-tabbar lg:hidden shrink-0 w-full"
    >
      <div className="gs-mob-tabbar-grid">
        {MOBILE_PRIMARY_TABS.map((spec) => {
          const isActive = activeTab === spec.id;
          return (
            <button
              key={spec.id}
              type="button"
              data-testid={spec.testId}
              data-active={isActive ? "true" : "false"}
              aria-current={isActive ? "page" : undefined}
              onClick={() => {
                void triggerHapticFeedback("selection");
                onSelectTab(spec.id);
              }}
              className="gs-mob-tab"
            >
              <StudioIcon
                name={spec.icon}
                size="lg"
                weight={isActive ? "bold" : "regular"}
              />
              <span className="truncate">{spec.label}</span>
              {spec.id === "inbox" && needsYouCount > 0 ? (
                <span
                  data-testid="mobile-tab-inbox-badge"
                  data-badge-role="v1-nav-inbox-badge"
                  className="gs-mob-tab-badge tabular-nums"
                >
                  {formattedBadge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
