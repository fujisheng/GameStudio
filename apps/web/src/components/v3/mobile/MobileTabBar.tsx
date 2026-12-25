import { useState, type MouseEvent } from "react";
import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import type { MobileRootTab } from "../../../lib/mobile-navigation";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import {
  MobileMorePopover,
  type MobileMoreItemId,
} from "./MobileMorePopover";
import "../../../styles/mobile-v2.css";

export type MulticaMobileTabId = "inbox" | "board" | "comm" | "preview";

export interface MobileTabBarProps {
  activeTab: MobileRootTab;
  needsYouCount: number;
  runningAgentsCount: number;
  serverVersion?: string | null;
  wsStatus?: WsConnectionStatus;
  onSelectTab: (tab: MobileRootTab) => void;
  onSelectMulticaTab?: (tab: MulticaMobileTabId) => void;
  onSelectMoreItem?: (item: MobileMoreItemId) => void;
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

/**
 * Multica UI v2 移动端底部导航：
 * 4 个直达 Tab（收件箱［唯一数字角标］ / 看板 / 会话 / 预览）+「更多」锚定浮层触发器。
 * 取消旧 26px 顶部额度细条；当从设置页触发额度 Sheet 时按需挂载 SubscriptionQuotaEntry portal。
 */
export function MobileTabBar({
  activeTab,
  needsYouCount,
  onSelectTab,
  onSelectMulticaTab,
  onSelectMoreItem,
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
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const [moreOpen, setMoreOpen] = useState(false);

  const activeStudioTab = studio?.activeTab;
  const projectViewMode = studio?.projectViewMode;
  const isMobileMeOverlayOpen =
    activeTab === "me" &&
    activeStudioTab !== "settings" &&
    activeStudioTab !== "member_templates";

  const targetProject = studio
    ? (studio.selectedProjectId !== "all"
        ? studio.projects.find((p) => p.id === studio.selectedProjectId) ?? null
        : null) ??
      studio.projects[0] ??
      null
    : null;

  const isInboxActive = studio
    ? (activeStudioTab === "triage" || activeStudioTab === "inbox") &&
      !isMobileMeOverlayOpen
    : activeTab === "triage";

  const isBoardActive = studio
    ? activeStudioTab === "chat" &&
      (projectViewMode === "overview" || projectViewMode === "board") &&
      !isMobileMeOverlayOpen
    : activeTab === "project";

  const isCommActive = studio
    ? activeStudioTab === "chat" &&
      (projectViewMode === "comm" || projectViewMode === "chat") &&
      !isMobileMeOverlayOpen
    : false;

  const isPreviewActive = studio
    ? activeStudioTab === "chat" &&
      projectViewMode === "preview" &&
      !isMobileMeOverlayOpen
    : false;

  const activeMoreItem: MobileMoreItemId | null = (() => {
    if (!studio) {
      if (activeTab === "overview") return "overview";
      if (activeTab === "me") return "settings";
      return null;
    }
    if (isMobileMeOverlayOpen || activeStudioTab === "settings") {
      return "settings";
    }
    if (activeStudioTab === "global_board" || activeStudioTab === "global_home") {
      return "overview";
    }
    if (activeStudioTab === "chat") {
      if (projectViewMode === "reports") return "reports";
      if (projectViewMode === "knowledge") return "wiki";
      if (projectViewMode === "team" || projectViewMode === "skills") return "team";
    }
    return null;
  })();

  const isMoreActive =
    moreOpen ||
    (!isInboxActive && !isBoardActive && !isCommActive && !isPreviewActive);

  const clearMeOverlayIfNeeded = () => {
    if (isMobileMeOverlayOpen) {
      onSelectTab("overview");
    }
  };

  const closeDockIfOpen = () => {
    if (studio?.executionDrawerOpen) {
      rightDock?.closeRightDock?.();
    }
  };

  const handleInbox = () => {
    void triggerHapticFeedback("selection");
    setMoreOpen(false);
    closeDockIfOpen();
    onSelectTab("triage");
    onSelectMulticaTab?.("inbox");
  };

  const handleBoard = () => {
    void triggerHapticFeedback("selection");
    setMoreOpen(false);
    closeDockIfOpen();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (targetProject) {
        if (v3) {
          v3.enterProjectBoard(targetProject.id, { navigationMode: "peer" });
        } else {
          studio.openProjectView(targetProject.id, "overview", {
            navigationMode: "peer",
          });
        }
      } else {
        onSelectTab("overview");
      }
    } else {
      onSelectTab("project");
    }
    onSelectMulticaTab?.("board");
  };

  const handleComm = () => {
    void triggerHapticFeedback("selection");
    setMoreOpen(false);
    closeDockIfOpen();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (targetProject) {
        if (v3) {
          v3.enterProjectComm(targetProject.id, { navigationMode: "peer" });
        } else {
          studio.openProjectView(targetProject.id, "comm", {
            navigationMode: "peer",
          });
        }
      } else {
        studio.setActiveTab("global_chat", { navigationMode: "peer" });
      }
    }
    onSelectMulticaTab?.("comm");
  };

  const handlePreview = () => {
    void triggerHapticFeedback("selection");
    setMoreOpen(false);
    closeDockIfOpen();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (targetProject) {
        studio.openProjectView(targetProject.id, "preview", {
          navigationMode: "peer",
        });
      } else {
        onSelectTab("overview");
      }
    }
    onSelectMulticaTab?.("preview");
  };

  const handleMoreToggle = (ev: MouseEvent<HTMLButtonElement>) => {
    ev.preventDefault();
    void triggerHapticFeedback("light");
    setMoreOpen((prev) => !prev);
  };

  const handleMoreSelect = (item: MobileMoreItemId) => {
    setMoreOpen(false);
    closeDockIfOpen();
    onSelectMoreItem?.(item);
    if (!studio) {
      if (item === "overview") onSelectTab("overview");
      if (item === "settings") onSelectTab("me");
      return;
    }
    if (item === "overview") {
      onSelectTab("overview");
      return;
    }
    clearMeOverlayIfNeeded();
    if (item === "settings") {
      studio.openSettings("general");
      return;
    }
    if (!targetProject) {
      onSelectTab("overview");
      return;
    }
    const mode =
      item === "reports"
        ? "reports"
        : item === "wiki"
          ? "knowledge"
          : "team";
    studio.openProjectView(targetProject.id, mode, { navigationMode: "peer" });
  };

  const formattedBadge =
    needsYouCount > 99 ? "99+" : String(Math.max(0, needsYouCount));

  return (
    <>
      <MobileMorePopover
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        activeItem={activeMoreItem}
        hasProject={studio ? Boolean(targetProject) : true}
        onSelectItem={handleMoreSelect}
      />

      {quotaOpen ? (
        <div className="gs-mob-sr-quota" aria-hidden="true">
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
      ) : null}

      <nav
        data-testid="mobile-tab-bar"
        data-multica-v2="true"
        aria-label="移动端底部导航"
        className="gs-v3-mobile-tabbar gs-mob-tabbar lg:hidden shrink-0 w-full"
      >
        <div className="gs-mob-tabbar-grid">
          <button
            type="button"
            data-testid="mobile-tab-inbox"
            data-active={isInboxActive ? "true" : "false"}
            aria-current={isInboxActive ? "page" : undefined}
            onClick={handleInbox}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="inbox"
              size="md"
              weight={isInboxActive ? "bold" : "regular"}
            />
            <span className="truncate">收件箱</span>
            {needsYouCount > 0 ? (
              <span
                data-testid="mobile-tab-inbox-badge"
                className="gs-mob-tab-badge tabular-nums"
              >
                {formattedBadge}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            data-testid="mobile-tab-board"
            data-active={isBoardActive ? "true" : "false"}
            aria-current={isBoardActive ? "page" : undefined}
            onClick={handleBoard}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="kanban"
              size="md"
              weight={isBoardActive ? "bold" : "regular"}
            />
            <span className="truncate">看板</span>
          </button>

          <button
            type="button"
            data-testid="mobile-tab-comm"
            data-active={isCommActive ? "true" : "false"}
            aria-current={isCommActive ? "page" : undefined}
            onClick={handleComm}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="message"
              size="md"
              weight={isCommActive ? "bold" : "regular"}
            />
            <span className="truncate">会话</span>
          </button>

          <button
            type="button"
            data-testid="mobile-tab-preview"
            data-active={isPreviewActive ? "true" : "false"}
            aria-current={isPreviewActive ? "page" : undefined}
            onClick={handlePreview}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="play"
              size="md"
              weight={isPreviewActive ? "bold" : "regular"}
            />
            <span className="truncate">预览</span>
          </button>

          <button
            type="button"
            data-testid="mobile-tab-more"
            data-active={isMoreActive ? "true" : "false"}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={handleMoreToggle}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="more-horizontal"
              size="md"
              weight={isMoreActive ? "bold" : "regular"}
            />
            <span className="truncate">更多</span>
          </button>
        </div>
      </nav>
    </>
  );
}
