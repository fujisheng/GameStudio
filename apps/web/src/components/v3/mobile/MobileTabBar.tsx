import { Suspense, lazy, useState, type MouseEvent } from "react";
import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import {
  closeMobileStudioPagesOverlay,
  openMobileStudioPagesOverlay,
  useMobileStudioPagesOverlayOpen,
  type MobileRootTab,
} from "../../../lib/mobile-navigation";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { useNotificationsStore } from "../../../lib/v3/notifications";
import {
  deriveActiveDomain,
  useOptionalWorkspaceV3,
} from "../../../lib/v3/workspace-context";
import {
  setGlobalPreviewProjectId,
  setGlobalTaskTarget,
} from "../../../lib/v3/workspace-scope";
import { resolveRailDomain, useAllProjectsSubView } from "../shell/Col2DomainHost";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import {
  MobileMorePopover,
  type MobileMoreItemId,
} from "./MobileMorePopover";
import "../../../styles/mobile-v2.css";

const LazyMobileStudioPagesList = lazy(() =>
  import("./MobileStudioPagesList").then((m) => ({
    default: m.MobileStudioPagesList,
  })),
);

export type MulticaMobileTabId = "inbox" | "comm" | "tasks" | "board" | "preview";

export interface MobileTabBarProps {
  activeTab: MobileRootTab;
  needsYouCount: number;
  runningAgentsCount: number;
  serverVersion?: string | null;
  wsStatus?: WsConnectionStatus;
  onSelectTab: (tab: MobileRootTab) => void;
  onSelectMulticaTab?: (tab: MulticaMobileTabId) => void;
  onSelectMoreItem?: (item: MobileMoreItemId) => void;
  onCloseMobileMeOverlay?: () => void;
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
 * Unified UI v3 / v8 移动端底部导航：
 * 5 等分入口（收件箱［唯一数字角标］ / 会话 / 任务 / 预览 / 更多）。
 */
export function MobileTabBar({
  activeTab,
  needsYouCount,
  onSelectTab,
  onSelectMulticaTab,
  onSelectMoreItem,
  onCloseMobileMeOverlay,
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
  const allProjectsSubView = useAllProjectsSubView();
  const rightDock = useOptionalRightDockActions();
  const notificationsStore = useNotificationsStore();
  const [moreOpen, setMoreOpen] = useState(false);
  const studioPagesOverlayOpen = useMobileStudioPagesOverlayOpen();

  useBackOverlay(
    studioPagesOverlayOpen,
    closeMobileStudioPagesOverlay,
    "mobile-studio-pages-overlay",
  );

  const hasUnreadNotifications =
    needsYouCount > 0 || notificationsStore.items.some((item) => !item.read);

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

  const isMoreOverlayActive = moreOpen || studioPagesOverlayOpen;
  const effectiveDomain = studio
    ? resolveRailDomain(
        v3?.activeDomain ??
          deriveActiveDomain(activeStudioTab ?? "chat", projectViewMode ?? "overview"),
        activeStudioTab ?? "chat",
      )
    : null;

  const isInboxActive = studio
    ? effectiveDomain === "inbox" && !isMobileMeOverlayOpen && !isMoreOverlayActive
    : activeTab === "triage" && !isMoreOverlayActive;

  const isCommActive = studio
    ? effectiveDomain === "comm" && !isMobileMeOverlayOpen && !isMoreOverlayActive
    : false;

  const isTasksActive = studio
    ? effectiveDomain === "tasks" && !isMobileMeOverlayOpen && !isMoreOverlayActive
    : activeTab === "project" && !isMoreOverlayActive;

  const isPreviewActive = studio
    ? effectiveDomain === "preview" && !isMobileMeOverlayOpen && !isMoreOverlayActive
    : false;

  const activeMoreItem: MobileMoreItemId | null = (() => {
    if (studioPagesOverlayOpen) {
      return "studio_pages";
    }
    if (!studio) {
      if (activeTab === "overview") return "board";
      if (activeTab === "me") return "settings";
      return null;
    }
    if (isMobileMeOverlayOpen || effectiveDomain === "settings") {
      return "settings";
    }
    if (effectiveDomain === "board") return "board";
    if (effectiveDomain === "docs") return "docs";
    if (effectiveDomain === "team") return "team";
    return null;
  })();

  const isMoreActive =
    moreOpen ||
    studioPagesOverlayOpen ||
    (!isInboxActive && !isCommActive && !isTasksActive && !isPreviewActive);

  const clearMeOverlayIfNeeded = () => {
    if (isMobileMeOverlayOpen) {
      if (onCloseMobileMeOverlay) {
        onCloseMobileMeOverlay();
      } else {
        onSelectTab("project");
      }
    }
  };

  const closeOverlaysForTabSwitch = () => {
    setMoreOpen(false);
    closeMobileStudioPagesOverlay();
    if (studio?.executionDrawerOpen) {
      rightDock?.closeRightDock?.();
    }
  };

  const handleInbox = () => {
    void triggerHapticFeedback("selection");
    closeOverlaysForTabSwitch();
    onSelectTab("triage");
    onSelectMulticaTab?.("inbox");
  };

  const handleTasks = () => {
    void triggerHapticFeedback("selection");
    closeOverlaysForTabSwitch();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (v3?.isAllProjectsScope) {
        setGlobalTaskTarget(null);
        v3.setActiveDomain("tasks");
      } else if (targetProject) {
        if (v3?.enterProjectTasks) {
          v3.enterProjectTasks(targetProject.id, {
            navigationMode: "peer",
            itemId: null,
            standaloneReportId: null,
            standaloneWorkView: null,
          });
        } else {
          studio.openProjectView(targetProject.id, "board", {
            navigationMode: "peer",
          });
        }
      } else {
        onSelectTab("overview");
      }
    } else {
      onSelectTab("project");
    }
    onSelectMulticaTab?.("tasks");
  };

  const handleComm = () => {
    void triggerHapticFeedback("selection");
    closeOverlaysForTabSwitch();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (v3?.isAllProjectsScope) {
        const commTab =
          allProjectsSubView.comm === "discussions" ? "discussions" : "global_chat";
        studio.setActiveTab(commTab, { navigationMode: "peer" });
      } else if (targetProject) {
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
    closeOverlaysForTabSwitch();
    if (studio) {
      clearMeOverlayIfNeeded();
      if (v3?.isAllProjectsScope) {
        if (effectiveDomain === "preview") {
          setGlobalPreviewProjectId(null);
        }
        v3.setActiveDomain("preview");
      } else if (targetProject) {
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
    onSelectMoreItem?.(item);

    if (item === "browser") {
      closeMobileStudioPagesOverlay();
      if (rightDock) {
        rightDock.openRightDockPane({
          kind: "browser",
          payload: { tabSlot: "default" },
        });
      } else {
        studio?.openRightDockPane({
          kind: "browser",
          payload: { tabSlot: "default" },
        });
      }
      return;
    }
    if (item === "trace") {
      closeMobileStudioPagesOverlay();
      const payload = { projectId: targetProject?.id ?? null };
      if (rightDock) {
        rightDock.openRightDockPane({ kind: "trace", payload });
      } else {
        studio?.openRightDockPane({ kind: "trace", payload });
      }
      return;
    }
    if (item === "connectors") {
      closeMobileStudioPagesOverlay();
      if (rightDock) {
        rightDock.openRightDockPane({ kind: "connectors", payload: {} });
      } else {
        studio?.openRightDockPane({ kind: "connectors", payload: {} });
      }
      return;
    }
    if (item === "notifications") {
      closeMobileStudioPagesOverlay();
      v3?.openNotificationCenter?.();
      return;
    }
    if (item === "studio_pages") {
      if (studio?.executionDrawerOpen) {
        rightDock?.closeRightDock?.();
      }
      openMobileStudioPagesOverlay();
      return;
    }

    closeOverlaysForTabSwitch();
    if (!studio) {
      if (item === "overview") onSelectTab("overview");
      if (item === "settings") onSelectTab("me");
      return;
    }
    if (item === "overview") {
      onSelectTab("overview");
      return;
    }
    if (item === "settings") {
      onSelectTab("me");
      return;
    }
    clearMeOverlayIfNeeded();
    if (item === "board") {
      if (v3?.isAllProjectsScope) {
        const boardTab =
          allProjectsSubView.board === "workflows"
            ? "workflows"
            : allProjectsSubView.board === "studio"
              ? "studio"
              : "global_board";
        studio.setActiveTab(boardTab, { navigationMode: "peer" });
        return;
      }
      if (targetProject) {
        if (v3?.enterProjectBoard) {
          v3.enterProjectBoard(targetProject.id, {
            navigationMode: "peer",
            autoCollapseCol2: false,
          });
        } else {
          studio.openProjectView(targetProject.id, "overview", {
            navigationMode: "peer",
          });
        }
      } else {
        onSelectTab("overview");
      }
      return;
    }
    if (item === "team" && v3?.isAllProjectsScope) {
      const teamTab =
        allProjectsSubView.team === "capabilities" ||
        allProjectsSubView.team === "nodes" ||
        allProjectsSubView.team === "users" ||
        allProjectsSubView.team === "member_templates"
          ? allProjectsSubView.team
          : "member_templates";
      studio.setActiveTab(teamTab, { navigationMode: "peer" });
      return;
    }
    if ((item === "docs" || item === "wiki") && v3?.isAllProjectsScope) {
      v3.setActiveDomain("docs");
      return;
    }
    if (!targetProject) {
      onSelectTab("overview");
      return;
    }
    if (item === "reports") {
      if (v3?.openWorkRollup) {
        v3.openWorkRollup(targetProject.id);
      } else {
        studio.openTaskReport(null, targetProject.id, {
          navigationMode: "peer",
          target: "center",
        });
      }
      return;
    }
    const mode =
      item === "docs" || item === "wiki"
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
        hasUnreadNotifications={hasUnreadNotifications}
        onSelectItem={handleMoreSelect}
      />

      {studioPagesOverlayOpen ? (
        <div
          data-testid="mobile-studio-pages-overlay"
          className="gs-mob-studio-overlay lg:hidden"
        >
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                正在加载全部项目与工作室…
              </div>
            }
          >
            <LazyMobileStudioPagesList
              needsYouCount={needsYouCount}
              onBack={closeMobileStudioPagesOverlay}
              onNavigate={(tab) => {
                closeMobileStudioPagesOverlay();
                clearMeOverlayIfNeeded();
                if (!studio && tab === "global_board") {
                  onSelectTab("overview");
                  return;
                }
                studio?.setActiveTab(tab, { navigationMode: "drill" });
              }}
            />
          </Suspense>
        </div>
      ) : null}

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
                data-badge-role="v1-nav-inbox-badge"
                className="gs-mob-tab-badge tabular-nums"
              >
                {formattedBadge}
              </span>
            ) : null}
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
            data-testid="mobile-tab-tasks"
            data-active={isTasksActive ? "true" : "false"}
            aria-current={isTasksActive ? "page" : undefined}
            onClick={handleTasks}
            className="gs-mob-tab"
          >
            <StudioIcon
              name="clipboard-check"
              size="md"
              weight={isTasksActive ? "bold" : "regular"}
            />
            <span className="truncate">任务</span>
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
              name="gamepad"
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
